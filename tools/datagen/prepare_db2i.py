#!/usr/bin/env python3
"""Writes the plan for loading a data set into the native engine with jdbc/LoadPlan.java. See README.md.

NATIVE VERIFICATION PENDING: the plan was compared with the DDL sources, it never ran on an IBM i.
"""
import argparse
import sys
from pathlib import Path

from nxload.plan import plan_lines
from nxload.postgres import Refused, check_files, read_manifest
from nxload.target import Mapping, schema_of_sources

SOURCES = Path(__file__).resolve().parents[2] / "native/ibmi/qsqlsrc"


def main(arguments=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("folder", type=Path, help="folder with the CSV files and manifest.json")
    parser.add_argument("--plan", type=Path, help="file to write, default load-db2i.plan in the folder")
    parser.add_argument("--sources", type=Path, default=SOURCES, help="folder of the DDL sources the mapping is compared with")
    parser.add_argument("--schema", help="library of the tables, default NXDATA")
    parser.add_argument("--program-library", default="NEXUS400", help="library with the data area NXFAULT, the mark of a sandbox build")
    options = parser.parse_args(arguments)
    try:
        manifest, mapping = read_manifest(options.folder), Mapping("db2i")
        mapping.schema = options.schema or mapping.schema
        if not options.sources.is_dir():
            raise Refused(f"{options.sources} does not exist. Name the DDL sources with --sources")
        problems = mapping.drift(schema_of_sources(options.sources))
        if problems:
            raise Refused("The DDL sources differ from mapping/db2i.json:\n  " + "\n  ".join(problems))
        check_files(options.folder, manifest)
        plan = options.plan or options.folder / "load-db2i.plan"
        with plan.open("w", encoding="utf-8", newline="\n") as file:
            file.writelines("\t".join(fields) + "\n" for fields in plan_lines(manifest, mapping, program_library=options.program_library))
    except (Refused, OSError, ValueError) as problem:
        print(f"No plan written. {problem}", file=sys.stderr)
        return 1
    print(f"The mapping fits {options.sources}. Plan: {plan}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
