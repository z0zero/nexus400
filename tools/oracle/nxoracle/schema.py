"""Validator for the JSON Schema keywords used under contracts/schema. Standard library only."""
import re

TYPES = {"object": dict, "array": list, "string": str, "null": type(None), "boolean": bool}


def is_type(value, name):
    if name == "integer":
        return type(value) is int
    return isinstance(value, TYPES[name])


def violations(value, schema, root=None, path="$"):
    """Return a list of readable violations."""
    root = root or schema
    if "$ref" in schema:
        schema = root["$defs"][schema["$ref"].rsplit("/", 1)[1]]
    found = []
    names = schema.get("type", [])
    names = [names] if isinstance(names, str) else names
    if names and not any(is_type(value, n) for n in names):
        return [f"{path}: expected {names}"]
    if "const" in schema and value != schema["const"]:
        found.append(f"{path}: must equal {schema['const']!r}")
    if "enum" in schema and value not in schema["enum"]:
        found.append(f"{path}: {value!r} is not allowed")
    if isinstance(value, str) and "pattern" in schema and not re.search(schema["pattern"], value):
        found.append(f"{path}: {value!r} does not match {schema['pattern']}")
    if type(value) is int and value < schema.get("minimum", value):
        found.append(f"{path}: below {schema['minimum']}")
    if isinstance(value, list):
        if len(value) < schema.get("minItems", 0):
            found.append(f"{path}: too few items")
        for index, item in enumerate(value):
            found += violations(item, schema.get("items", {}), root, f"{path}[{index}]")
    if isinstance(value, dict):
        known, extra = schema.get("properties", {}), schema.get("additionalProperties", True)
        found += [f"{path}: missing {name}" for name in schema.get("required", []) if name not in value]
        for name, item in value.items():
            if name in known or isinstance(extra, dict):
                found += violations(item, known.get(name, extra), root, f"{path}.{name}")
            elif extra is False:
                found.append(f"{path}: unexpected {name}")
    return found
