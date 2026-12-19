"""JSON Schema for structured output, from Pydantic models.

claude takes the schema as Pydantic writes it. codex (OpenAI structured outputs) needs the strict form:
no $ref, every property required, additionalProperties false. Optional fields become nullable.
"""

from __future__ import annotations

import copy
from typing import Any

from pydantic import BaseModel


def json_schema(model: type[BaseModel]) -> dict[str, Any]:
    return model.model_json_schema()


def _inline(node: Any, defs: dict[str, Any]) -> Any:
    if isinstance(node, dict):
        ref = node.get("$ref")
        if isinstance(ref, str) and ref.startswith("#/$defs/"):
            return _inline(copy.deepcopy(defs[ref.split("/")[-1]]), defs)
        return {k: _inline(v, defs) for k, v in node.items() if k != "$defs"}
    if isinstance(node, list):
        return [_inline(v, defs) for v in node]
    return node


_METADATA = ("default", "title")


def _strict(node: Any) -> Any:
    if isinstance(node, dict):
        # `properties` maps field names to schemas: never drop its keys (a field may be named "title").
        node = {
            k: ({name: _strict(sub) for name, sub in v.items()} if k == "properties" else _strict(v))
            for k, v in node.items()
            if k not in _METADATA
        }
        if node.get("type") == "object" and "properties" in node:
            props: dict[str, Any] = node["properties"]
            required = set(node.get("required", []))
            for key, prop in props.items():
                if key not in required and "type" in prop and isinstance(prop["type"], str):
                    prop["type"] = [prop["type"], "null"]
            node["required"] = list(props)
            node["additionalProperties"] = False
        return node
    if isinstance(node, list):
        return [_strict(v) for v in node]
    return node


def strict_json_schema(model: type[BaseModel]) -> dict[str, Any]:
    raw = model.model_json_schema()
    return _strict(_inline(raw, raw.get("$defs", {})))
