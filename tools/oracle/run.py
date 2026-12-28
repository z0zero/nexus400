#!/usr/bin/env python3
"""Run parity scenarios on the independent sequential oracle.

  python3 tools/oracle/run.py --scenario SC-001            print the normalised document
  python3 tools/oracle/run.py --scenario SC-001 --write    refresh one expected document
  python3 tools/oracle/run.py --all --write                refresh every expected document and coverage.json
  python3 tools/oracle/run.py --all --check                verify schemas, expectations, anchors, documents and coverage

Conventions the scenarios rely on:
- A repeated step reports counts only. Each command counts under exactly one key: STATUS:replayed for a replayed
  result, STATUS:SYMBOL for a rejection or failure, STATUS otherwise. Fifty equal requests with one key therefore give
  {"POSTED": 1, "POSTED:replayed": 49}.
- Anchors describe the state after the last step. The oracle also requires every reconciliation check to pass there.
- seedOverrides.businessDate moves only the open business day. Seeded accounts, activity dates, term deposits, loans,
  tills, rates and journals keep their dates.
- seedOverrides.closeSeedTill closes the seeded till at its expected cash and treats that TIC journal as seed data.
- A numeric part in a placeholder selects an array element, for example ${deposit.result.riskFlags.0}.
"""
import argparse
import json
import sys

from nxoracle import CONTRACTS, coverage, schema
from nxoracle.scenario import EXPECTED, Run, load, scenario_paths

COVERAGE = CONTRACTS / "fixtures" / "coverage.json"


def render(value, indent=0, width=150):
    """JSON with short values kept on one line, so documents stay reviewable."""
    flat = json.dumps(value, ensure_ascii=False)
    if len(flat) + indent <= width or not isinstance(value, (dict, list)):
        return flat
    pad = " " * (indent + 1)
    if isinstance(value, dict):
        rows = [f"{pad}{json.dumps(k)}: {render(v, indent + 1, width)}" for k, v in value.items()]
        return "{\n" + ",\n".join(rows) + "\n" + " " * indent + "}"
    return "[\n" + ",\n".join(pad + render(v, indent + 1, width) for v in value) + "\n" + " " * indent + "]"


def execute(path):
    scenario = load(path)
    invalid = schema.violations(scenario, load(CONTRACTS / "schema" / "scenario.schema.json"))
    if scenario.get("id") != path.stem:
        invalid.append("id differs from the file name")
    if invalid:
        sys.exit(f"{path.name}: " + "; ".join(invalid))
    run = Run(scenario)
    run.problems += schema.violations(run.document, load(CONTRACTS / "schema" / "normalised-state.schema.json"))
    return run


def main():
    parser = argparse.ArgumentParser(description="Independent oracle for the Nexus400 engine contract")
    parser.add_argument("--scenario", help="scenario id or its prefix, for example SC-001")
    parser.add_argument("--all", action="store_true")
    parser.add_argument("--write", action="store_true")
    parser.add_argument("--check", action="store_true")
    options = parser.parse_args()
    paths = [p for p in scenario_paths() if options.all or options.scenario and p.stem.startswith(options.scenario)]
    if not paths:
        parser.error("no matching scenario")
    runs, failures = [execute(p) for p in paths], 0
    outputs = {EXPECTED / f"{r.scenario['id']}.json": render(r.document) + "\n" for r in runs}
    if options.all:
        report = coverage.build(runs)
        outputs[COVERAGE] = render(report) + "\n"
        unexplained = [k for k, v in report["uncovered"].items() if v == "UNEXPLAINED"]
        if unexplained:
            print("uncovered without a reason:", ", ".join(unexplained))
            failures += 1
        stale = {p.name for p in EXPECTED.glob("*.json")} - {p.name for p in outputs}
        if stale:
            print("expected documents without a scenario:", ", ".join(sorted(stale)))
            failures += 1
    for run in runs:
        failures += bool(run.problems)
        if options.write or options.check or run.problems:
            document = run.document
            print(f"{'FAIL' if run.problems else 'ok  '} {run.scenario['id']}: {len(document['steps'])} steps, {len(document['journals'])} journals")
        for problem in run.problems:
            print("     " + problem)
    for path, content in outputs.items():
        if options.write and not failures:
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(content, encoding="utf-8")
        elif options.check and (not path.exists() or path.read_text(encoding="utf-8") != content):
            print(f"stale: {path.relative_to(CONTRACTS.parent)}")
            failures += 1
    if not (options.write or options.check):
        print("".join(outputs[EXPECTED / f"{r.scenario['id']}.json"] for r in runs), end="")
    print(f"{len(runs)} scenarios, {failures} problems", file=sys.stderr)
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
