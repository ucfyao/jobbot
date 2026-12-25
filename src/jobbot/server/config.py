"""Reading and editing the config directory from the dashboard.

Every file is checked with the same models jobbot loads it with before it is written; a file that
would not load is refused with the fields at fault. A write keeps the previous text as <file>.bak and
replaces the file in one step. Form edits change keys in place (ruamel round trip), so the comments
in the YAML stay where they were.
"""

from __future__ import annotations

import copy
import io
import os
import re
import threading
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Literal

import yaml
from pydantic import BaseModel, Field, ValidationError
from ruamel.yaml import YAML
from ruamel.yaml.comments import CommentedMap, CommentedSeq
from ruamel.yaml.representer import RoundTripRepresenter
from ruamel.yaml.scalarstring import DoubleQuotedScalarString

from jobbot.apply.answers import AnswerRule
from jobbot.domain.models import CandidateProfile
from jobbot.settings import ConfigModel, Employers, Settings, explain, help_of

Kind = Literal["yaml", "markdown"]


class FieldError(BaseModel):
    loc: str  # "search.queries.0.keywords", or "" for the whole file
    message: str
    line: int | None = None


def _describe(error: FieldError) -> str:
    where = " ".join(part for part in (f"line {error.line}" if error.line else "", error.loc) if part)
    return f"{where}: {error.message}" if where else error.message


def _line_of(text: str, loc: str) -> int | None:
    """The line of the setting at `loc` ("search.queries.0.keywords"), or of the deepest part there is."""
    node, line = yaml.compose(text), None
    for key in loc.split("."):
        if isinstance(node, yaml.MappingNode):
            found = next(((k, v) for k, v in node.value if k.value == key), None)
            if found is None:
                break
            line, node = found[0].start_mark.line + 1, found[1]
        elif isinstance(node, yaml.SequenceNode) and key.isdigit() and int(key) < len(node.value):
            node = node.value[int(key)]
            line = node.start_mark.line + 1
        else:
            break
    return line


class Invalid(Exception):
    def __init__(self, errors: list[FieldError]) -> None:
        super().__init__(errors)
        self.errors = errors

    def __str__(self) -> str:
        return "; ".join(_describe(e) for e in self.errors)  # lines are added after it is raised


class Sensitive(Exception):
    """A change the person must confirm first: it sends for them, or touches an account."""

    def __init__(self, title: str, text: str, action: str) -> None:
        super().__init__(title)
        self.title, self.text, self.action = title, text, action


class InUse(Exception):
    """A file that cannot be deleted, with the reason to show."""


class AnswersFile(ConfigModel):
    account_password: str = Field(
        default="",
        description="Some job sites (Workday, iCIMS) need an account before you can apply. jobbot makes "
        "it, or signs in, with your email and this password. Empty: those forms are left for you. Use a "
        "password you use nowhere else: it is kept as plain text on this computer and sent to the AI "
        "model when it fills in a form.",
    )
    answers: list[AnswerRule] = Field(
        default_factory=list,
        description="Your answers to questions on forms. They win over your details; a question without one "
        "is asked of you.",
    )


_MODELS: dict[str, type[BaseModel]] = {
    "settings.yaml": Settings,
    "employers.yaml": Employers,
    "profile.yaml": CandidateProfile,
    "answers.yaml": AnswersFile,
}
_TEXT = ("preferences.md", "cv_template.md", "cover_template.md")


def explanations() -> dict[str, str]:
    """What every setting is for, by file and path ("settings.gate.match_threshold"): the `?` of the page."""
    files = {"settings": Settings, "profile": CandidateProfile, "answers": AnswersFile}
    return {f"{name}.{path}": text for name, model in files.items() for path, text in help_of(model).items()}


_MASTER = re.compile(r"^masters/[a-z0-9][a-z0-9_-]*\.md$")
# What the forms may change: whole sections, or single keys of one ("submit.auto_submit"). The rest of
# `notify`, and `server`, are left to the file editor.
FORM_KEYS = {
    "settings.yaml": {"search", "gate", "draft", "providers", "stages", "track", "mail"}
    | {"submit.auto_submit", "submit.auto_min_score", "submit.max_per_run"}
    | {"submit.agent_max_steps", "submit.by_hand_sites", "notify.macos"},
    "employers.yaml": set(Employers.model_fields),
    "profile.yaml": set(CandidateProfile.model_fields),
    "answers.yaml": set(AnswersFile.model_fields),
}


@dataclass(frozen=True)
class ConfigFile:
    name: str
    kind: Kind
    exists: bool


def _kind(name: str) -> Kind:
    return "markdown" if name.endswith(".md") else "yaml"


def allowed(name: str) -> bool:
    return name in _MODELS or name in _TEXT or bool(_MASTER.match(name))


@dataclass(frozen=True)
class Review:
    errors: list[str]  # files jobbot cannot load as they are
    warnings: list[str]  # loads, but needs a look (masters that disagree with the profile)
    searches: list[str] = field(default_factory=list)  # searches that name a master CV that is not there


class ConfigDir:
    def __init__(self, folder: Path, on_saved: Callable[[str], None] | None = None) -> None:
        self.folder = folder
        self.on_saved = on_saved or (lambda _name: None)
        self._writing = threading.Lock()  # requests run on several threads
        self._last: dict[str, tuple[str, str]] = {}  # each file's text before and after its latest save

    def path(self, name: str) -> Path:
        if not allowed(name):
            raise KeyError(name)
        return self.folder / name

    def files(self) -> list[ConfigFile]:
        names = [*_MODELS, *_TEXT]
        masters = self.folder / "masters"
        if masters.is_dir():
            found = [f"masters/{p.name}" for p in sorted(masters.glob("*.md"))]
            names += [name for name in found if allowed(name)]
        return [ConfigFile(name, _kind(name), (self.folder / name).is_file()) for name in names]

    def read(self, name: str) -> str:
        path = self.path(name)
        return path.read_text(encoding="utf-8") if path.is_file() else ""

    # ── Checking ─────────────────────────────────────────────────────────────

    @staticmethod
    def check(name: str, text: str) -> Any:
        """The file parsed and validated, or Invalid with what is wrong."""
        if not allowed(name):
            raise KeyError(name)
        if _kind(name) == "markdown":
            return text
        try:
            data = yaml.safe_load(text) or {}
        except yaml.YAMLError as error:
            mark = getattr(error, "problem_mark", None)
            line = mark.line + 1 if mark else None
            message = str(getattr(error, "problem", error))
            raise Invalid([FieldError(loc="", message=message, line=line)]) from error
        if not isinstance(data, dict):
            raise Invalid([FieldError(loc="", message="the file must hold key: value pairs at the top")])
        try:
            return ConfigDir._valid(name, data)
        except Invalid as error:
            for each in error.errors:
                each.line = _line_of(text, each.loc)
            raise

    def _ask_first(self, name: str, wanted: Any) -> None:
        """Raises Sensitive when the file, saved as `wanted`, would do what the person has to confirm."""
        try:
            now = self.check(name, self.read(name))
        except Invalid:
            now = _MODELS[name]() if name in _MODELS else None
        if isinstance(wanted, Settings) and isinstance(now, Settings) and wanted.submit.auto_submit:
            score = wanted.submit.auto_min_score
            if now.submit.auto_submit and score >= now.submit.auto_min_score:
                return
            raise Sensitive(
                "Send applications without asking you?",
                f"Apply sends every application that scores {score} and up with nothing to check, at once. "
                "A sent application cannot be taken back.",
                "Send without asking",
            )
        if isinstance(wanted, AnswersFile) and isinstance(now, AnswersFile):
            if now.account_password in ("", wanted.account_password):
                return
            gone = not wanted.account_password
            raise Sensitive(
                "Clear the password for job sites?" if gone else "Change the password for job sites?",
                "jobbot signs in with it to the accounts it made. "
                + (
                    "Without it, forms that need an account are left for you."
                    if gone
                    else "It does not change it on the sites."
                ),
                "Clear password" if gone else "Change password",
            )

    @staticmethod
    def _valid(name: str, data: dict[str, Any]) -> BaseModel:
        try:
            return _MODELS[name].model_validate(data)
        except ValidationError as error:
            errors = [FieldError(loc=loc, message=message) for loc, message in explain(error)]
            raise Invalid(errors) from error

    def review(self) -> Review:
        """Every config file checked as jobbot loads it: what the web page and `jobbot config check` show."""
        from jobbot.facts.profile import load_material, master_warnings
        from jobbot.mcp.plugins.loader import PluginError, load_plugins
        from jobbot.settings import ConfigError

        errors: list[str] = []
        for name in _MODELS:
            if (self.folder / name).is_file():
                try:
                    self.check(name, self.read(name))
                except Invalid as error:
                    errors.append(f"{name}: {error}")
        warnings: list[str] = []
        searches: list[str] = []
        if not errors:
            try:
                material = load_material(self.folder)
            except (ConfigError, ValueError):
                material = None  # no profile or no master CV yet: readiness asks for them, per stage
            if material:
                warnings = master_warnings(material)
                searches = [
                    f"the search '{q.keywords}' uses the CV '{q.master}', which is not there:"
                    " the default one is used"
                    for q in self.check("settings.yaml", self.read("settings.yaml")).search.queries
                    if q.master and q.master not in material.masters
                ]
        try:
            load_plugins(self.folder / "plugins")
        except PluginError as error:
            errors.append(str(error))
        return Review(errors, warnings, searches)

    # ── Writing ──────────────────────────────────────────────────────────────

    def write(self, name: str, text: str, *, confirmed: bool = False) -> None:
        """Save a file. Raises Sensitive for a change to confirm, unless it is `confirmed`."""
        wanted = self.check(name, text)
        if not confirmed:
            self._ask_first(name, wanted)
        path = self.path(name)
        path.parent.mkdir(parents=True, exist_ok=True)
        before = self.read(name)
        if path.is_file():
            path.with_name(path.name + ".bak").write_text(before, encoding="utf-8")
        tmp = path.with_name(f".{path.name}.tmp")
        tmp.write_text(text, encoding="utf-8")
        os.replace(tmp, path)
        self._last[name] = (before, text)
        self.on_saved(name)

    def undo(self, name: str, *, confirmed: bool = False) -> None:
        """Take the latest save of a file back, comments and all. Raises InUse when there is none, or when
        the file was changed by hand since."""
        before, after = self._last.get(name, (None, None))
        if before is None:
            raise InUse("there is nothing to undo")
        if self.read(name) != after:
            raise InUse(f"{name} was changed since: nothing was undone")
        self.write(name, before, confirmed=confirmed)

    def delete_master(self, name: str) -> None:
        """Remove a master CV; its text stays beside the others as <file>.bak. Raises InUse for the last
        one."""
        path = self.path(name)
        if not _MASTER.match(name) or not path.is_file():
            raise KeyError(name)
        with self._writing:
            if sum(f.name.startswith("masters/") for f in self.files()) < 2:
                raise InUse("this is your only master CV, and tailoring needs one: add another first")
            os.replace(path, path.with_name(path.name + ".bak"))

    def update_values(self, name: str, values: dict[str, Any], *, confirmed: bool = False) -> None:
        """Set single values from a form ("gate.match_threshold": 73) in one write. Everything else in the
        file stays as it is now, comments and edits made since the form was opened included.

        Either every value is saved or, when the result would not load, none is. None unsets an optional
        value; a list is replaced whole."""
        may = FORM_KEYS.get(name, set())
        for path in values:
            section = path.split(".")[0]
            if path not in may and section not in may:
                raise KeyError(path)
        with self._writing:
            current = self.check(name, self.read(name)).model_dump(mode="json")
            sections: dict[str, Any] = {}
            for path, value in values.items():
                section, *keys = path.split(".")
                if not keys:
                    sections[section] = value
                    continue
                at = sections.setdefault(section, copy.deepcopy(current.get(section)))
                for key in keys[:-1]:
                    at = at.setdefault(key, {}) if isinstance(at, dict) else None
                if not isinstance(at, dict):
                    raise KeyError(path)
                at[keys[-1]] = value
            wanted = self._valid(name, {**current, **sections}).model_dump(mode="json")
            self._update_sections(name, sections, wanted, confirmed)

    def _update_sections(
        self, name: str, sections: dict[str, Any], wanted: dict[str, Any], confirmed: bool
    ) -> None:
        """Write whole sections, keeping the file's comments and other keys. `wanted`: what the file is to
        mean then, defaults filled in."""
        rt = YAML()
        rt.Representer = _Representer
        rt.preserve_quotes = True
        rt.width = 4096
        rt.indent(mapping=2, sequence=4, offset=2)
        text = self.read(name)
        doc = rt.load(text) or CommentedMap()
        try:  # what the file means now, defaults filled in, to tell what the form really changed
            current = self.check(name, text).model_dump(mode="json")
        except Invalid:
            current = {}
        changed: dict[str, Any] = {}
        for key, value in sections.items():
            loaded = _drop_none(current.get(key))
            new = _drop_none(value)
            if new == loaded:
                continue
            raw = doc.get(key, CommentedMap() if isinstance(new, dict) else None)
            doc[key] = _merge(raw, loaded, new)
            changed[key] = new
        if not changed:
            return
        merged = _dump(rt, doc)
        # Leaving defaults out is only safe where a partial mapping is filled in key by key; a plain
        # dict field is replaced whole. If the file would not mean what the form
        # says, write that section in full.
        meant = self.check(name, merged).model_dump(mode="json")
        redo = [key for key in changed if meant.get(key) != wanted.get(key)]
        for key in redo:
            doc[key] = changed[key]
        if redo:
            merged = _dump(rt, doc)
        self.write(name, merged, confirmed=confirmed)


class _Representer(RoundTripRepresenter):
    """Quotes a text such as "yes" or "on": the file is read as YAML 1.1, where a plain one is a boolean."""

    def represent_text(self, data: str) -> Any:
        plain = yaml.SafeLoader("").resolve(yaml.ScalarNode, data, (True, False))
        style = None if plain == "tag:yaml.org,2002:str" else '"'
        return self.represent_scalar("tag:yaml.org,2002:str", data, style=style)


_Representer.add_representer(str, _Representer.represent_text)


def _dump(rt: YAML, doc: Any) -> str:
    out = io.StringIO()
    rt.dump(doc, out)
    return out.getvalue()


def _drop_none(value: Any) -> Any:
    """Unset optional fields stay out of the file rather than being written as `key: null`."""
    if isinstance(value, dict):
        return {k: _drop_none(v) for k, v in value.items() if v is not None}
    if isinstance(value, list):
        return [_drop_none(v) for v in value]
    return value


def _new_row(item: Any) -> Any:
    """A row added to a list, its own short lists on one line, as in the templates."""
    if not isinstance(item, dict):
        return item
    row = CommentedMap(item)
    for key, value in item.items():
        if isinstance(value, list) and all(isinstance(v, str) for v in value):
            row[key] = CommentedSeq(DoubleQuotedScalarString(v) for v in value)
            row[key].fa.set_flow_style()
    return row


def _merge(raw: Any, loaded: Any, new: Any) -> Any:
    """`new` laid over the file's text `raw` (whose validated value is `loaded`), changing as little
    text as possible: what did not change keeps its quoting, flow style and comments, and a key the
    file leaves out stays out while the form keeps its default."""
    if raw is not None and loaded == new:
        return raw
    if isinstance(raw, CommentedMap) and isinstance(new, dict):
        full = loaded if isinstance(loaded, dict) else {}
        for gone in [k for k in raw if k not in new]:
            del raw[gone]
        for k, v in new.items():
            if k in raw:
                raw[k] = _merge(raw[k], full.get(k), v)
            elif k not in full or full[k] != v:
                raw[k] = _merge(CommentedMap(), full.get(k), v) if isinstance(v, dict) else v
        return raw
    if isinstance(raw, CommentedSeq) and isinstance(new, list):
        full = loaded if isinstance(loaded, list) and len(loaded) == len(raw) else list(raw)
        unused = list(range(len(raw)))
        items = []
        for at, item in enumerate(new):
            i = next((i for i in unused if full[i] == item), None)
            if i is not None:
                unused.remove(i)
                items.append(raw[i])
            elif at in unused and isinstance(raw[at], CommentedMap) and isinstance(item, dict):
                unused.remove(at)  # an edited row: laid over the row it was, so only the edited field changes
                items.append(_merge(raw[at], full[at], item))
            else:
                items.append(_new_row(item))
        seq = CommentedSeq(items)
        if raw.fa.flow_style():
            seq.fa.set_flow_style()
        return seq
    return new
