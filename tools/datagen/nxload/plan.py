"""Turns a data set and a mapping into the plan of the JDBC loader: one instruction per line, fields separated by tabs."""
import re

from .postgres import validation_statements

UNIT = {"journal": "journal_line"}  # Header and lines of a journal are written in the same transaction, the header first.


def one_line(statement):
    """The statement without comments and line breaks."""
    return re.sub(r"\s+", " ", re.sub(r"--[^\n]*", "", statement)).strip()


def plan_lines(manifest, mapping, constants=None, **names):
    files = {file["name"].removesuffix(".csv"): file for file in manifest["files"]}
    parameters = manifest["parameters"]
    yield ["dataset", f"{parameters['profile']}-{parameters['seed']}", str(parameters["financialTransactions"])]
    for guard in mapping.document["guards"]:
        sql = guard["sql"]
        for key, value in {"schema": mapping.schema, **names}.items():
            sql = sql.replace(f"{{{key}}}", value)
        yield ["guard", guard["expected"], guard["message"], sql]
    lines = {line for header, line in UNIT.items()}
    for table in mapping.tables:
        file, unit = files[table["name"]], UNIT.get(table["name"], "")
        yield ["table", table["name"], file["name"], str(file["rows"]), file["sha256"], "lines" if table["name"] in lines else "header" if unit else "plain"]
        for target, position, column in mapping.fields(table):
            yield ["column", target, column["type"], str(position), "", ""]
        positions = {column["name"]: index for index, column in enumerate(mapping.definitions[table["name"]]["columns"])}
        for target, rule in table.get("derived", {}).items():
            yield ["column", target, rule["type"], str(positions[rule["from"]]), rule.get("prefix", ""), str(rule.get("length", ""))]
        for target, name in table.get("constants", {}).items():
            yield ["constant", target, (constants or {})[name]]
    for key, sequence in mapping.document["sequences"].items():
        yield ["sequence", f"alter sequence {sequence} restart with {manifest['sequences'][key] + 1}"]
    for row in manifest["controlTotals"]["glAccounts"]:
        yield ["total", row["glCode"], row["currency"], row["debits"], row["credits"]]
    for name, statement in validation_statements().items():
        yield ["check", name, one_line(statement)]
