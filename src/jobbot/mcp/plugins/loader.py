"""Site plugins: what the agent needs to know about a site's forms, a Markdown file each (AIHawk plugins.py).

A plugin is a prompt, not code. Its front matter names the hosts it is for and, with `apply_path`, how a
posting's link becomes the form's link; its body goes into the agent's instructions on those sites. A
plugin with `when: always` goes into every form's instructions (menus.md). The bundled files are AIHawk's
(MIT, see THIRD_PARTY_NOTICES.md) with its `browser_evaluate` advice rewritten for jobbot-browser's tools;
a file of the same name in config/plugins/ wins over a bundled one.
"""

from __future__ import annotations

from dataclasses import dataclass
from importlib import resources
from importlib.resources.abc import Traversable
from pathlib import Path
from urllib.parse import urlsplit

import yaml


class PluginError(Exception):
    """A plugin file cannot be used."""


@dataclass(frozen=True)
class Plugin:
    name: str
    hosts: tuple[str, ...]
    instructions: str
    apply_path: str = ""
    always: bool = False

    def matches(self, url: str) -> bool:
        host = (urlsplit(url).hostname or "").lower()
        return any(host == known or host.endswith("." + known) for known in self.hosts)

    def form_url(self, url: str) -> str:
        """The link of the posting's form: the posting's own, or with the path that leads to the form."""
        if not self.apply_path:
            return url
        parts = urlsplit(url)
        path = parts.path.rstrip("/")
        if not path.endswith(self.apply_path):
            path += self.apply_path
        return parts._replace(path=path).geturl()


def parse_plugin(name: str, text: str) -> Plugin:
    if not text.startswith("---\n") or "\n---\n" not in text[4:]:
        raise PluginError(f"plugin {name}: it must start with a front matter between two --- lines")
    head, body = text[4:].split("\n---\n", 1)
    try:
        meta = yaml.safe_load(head) or {}
    except yaml.YAMLError as error:
        raise PluginError(f"plugin {name}: its front matter is not valid YAML: {error}") from error
    always = meta.get("when") == "always"
    hosts = meta.get("hosts")
    if meta.get("when") not in (None, "always"):
        raise PluginError(f"plugin {name}: `when` can only be always")
    if always and hosts is not None:
        raise PluginError(f"plugin {name}: a plugin for every form lists no hosts")
    if not always and (
        not isinstance(hosts, list) or not hosts or not all(isinstance(h, str) for h in hosts)
    ):
        raise PluginError(f"plugin {name}: `hosts` must list the sites it is for")
    if not body.strip():
        raise PluginError(f"plugin {name}: it has no instructions")
    names = tuple(host.lower() for host in hosts or ())
    return Plugin(
        str(meta.get("name") or name), names, body.strip(), str(meta.get("apply_path") or ""), always
    )


def _files(folder: Traversable | Path) -> dict[str, str]:
    return {
        item.name: item.read_text(encoding="utf-8-sig")
        for item in folder.iterdir()
        if item.name.endswith(".md")
    }


def load_plugins(own: Path | None = None) -> tuple[Plugin, ...]:
    """The bundled plugins and the person's own (`own` folder), which win over bundled ones of one name."""
    files = _files(resources.files("jobbot.mcp.plugins"))
    if own and own.is_dir():
        files |= _files(own)
    return tuple(parse_plugin(name.removesuffix(".md"), text) for name, text in sorted(files.items()))


def plugin_for(url: str, plugins: tuple[Plugin, ...]) -> Plugin | None:
    return next((plugin for plugin in plugins if not plugin.always and plugin.matches(url)), None)


def guidance(url: str, plugins: tuple[Plugin, ...]) -> str:
    """What the plugins say about the form at `url`: the site's own, then the ones for every form."""
    site = plugin_for(url, plugins)
    parts = [site.instructions] if site else []
    parts += [plugin.instructions for plugin in plugins if plugin.always]
    return "\n\n".join(parts)
