#!/usr/bin/env python3
"""Loads a generated data set into a Nexus400 sandbox on PostgreSQL. See README.md.

The password comes from PGPASSWORD or the password file of psql, never from the command line.
"""
import argparse
import json
import shlex
import sys
from pathlib import Path

from nxload.postgres import PostgresLoader, Refused, check_files
from nxload.session import DatabaseError, Session


def main(arguments=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("folder", type=Path, help="folder with the CSV files and manifest.json")
    parser.add_argument("--database", required=True, help="name of the database, it must be marked as a sandbox")
    parser.add_argument("--host")
    parser.add_argument("--port", type=int)
    parser.add_argument("--username")
    parser.add_argument("--psql", default="psql", help='command that starts psql, for example "docker exec -i my-container psql"')
    parser.add_argument("--allow-large", action="store_true", help="needed for more than 10,000 transactions")
    parser.add_argument("--replace", action="store_true", help="remove the bank in the database first, with sandbox_truncate()")
    parser.add_argument("--password-hash", help="BCrypt hash for the staff users. Default: the hash of the bank that is replaced")
    parser.add_argument("--report", type=Path, help="write sizes and times to this JSON file")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--check-only", action="store_true", help="check the database and the mapping, change nothing")
    mode.add_argument("--validate-only", action="store_true", help="validate a data set that was loaded before, change nothing")
    options = parser.parse_args(arguments)

    connection = [f"--{name}={value}" for name, value in (("dbname", options.database), ("host", options.host), ("port", options.port),
                                                          ("username", options.username)) if value is not None]
    try:
        with Session(shlex.split(options.psql), connection) as session:
            loader = PostgresLoader(session, options.database, options.folder)
            if not options.check_only:
                check_files(options.folder, loader.manifest)
            loader.guard(options.allow_large or options.check_only or options.validate_only, options.replace,
                         needs_empty=not (options.check_only or options.validate_only))
            loader.describe_protection()
            if options.check_only:
                print("The mapping fits the database. Nothing was changed.")
                return 0
            if options.validate_only:
                loader.validate()
            else:
                loader.load(options.password_hash)
                loader.vacuum()
            measured = loader.measurements()
    except (Refused, DatabaseError, OSError, ValueError) as problem:
        print(f"Not loaded. {problem}", file=sys.stderr)
        return 1
    print(f"Database size {measured['databaseBytes'] / 1e6:,.0f} MB, "
          + ", ".join(f"{name} {seconds:.1f} s" for name, seconds in measured["seconds"].items()))
    if options.report:
        options.report.write_text(json.dumps(measured, indent=2) + "\n", encoding="utf-8")
    return 0


if __name__ == "__main__":
    sys.exit(main())
