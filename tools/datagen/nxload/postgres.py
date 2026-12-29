"""Loads a data set into the sandbox of the reference server with COPY, in one transaction and with every trigger active."""
import json
import re
import time
from collections import Counter
from pathlib import Path

from nxverify.files import measure

from .session import quoted
from .target import Mapping

SMALL = 10_000  # Financial transactions that need no extra flag.
SEEDING_LOCK = 400_400  # The lock the server takes when it seeds or resets its sandbox.
ZONE = "Asia/Jakarta"
CHECKS = Path(__file__).resolve().parents[1] / "sql" / "validate.sql"


class Refused(Exception):
    """The load would not be safe or cannot succeed. Nothing was changed."""


def read_manifest(folder):
    manifest = json.loads((folder / "manifest.json").read_text(encoding="utf-8"))
    if manifest.get("format") != "nexus400-datagen/1" or manifest.get("synthetic") is not True:
        raise Refused(f"{folder} holds no data set of this generator")
    return manifest


def check_files(folder, manifest):
    for file in manifest["files"]:
        found = measure(folder / file["name"])[0] if (folder / file["name"]).is_file() else None
        if found != {name: file[name] for name in ("rows", "bytes", "sha256")}:
            raise Refused(f"{file['name']} is missing or differs from the manifest. Generate the data set again")


def is_sandbox(name, comment):
    """The mark is the word sandbox in the name of the database, or the words Nexus400 sandbox in its comment."""
    return "sandbox" in re.split(r"[^a-z0-9]+", name.lower()) or "nexus400 sandbox" in (comment or "").lower()


def validation_statements():
    """The named statements of sql/validate.sql."""
    parts = re.split(r"^-- name: (\w+)$", CHECKS.read_text(encoding="utf-8"), flags=re.MULTILINE)[1:]
    return {name: statement.strip().rstrip(";") for name, statement in zip(parts[::2], parts[1::2])}


class PostgresLoader:
    def __init__(self, session, database, folder, report=print):
        self.session, self.database, self.folder, self.report = session, database, folder, report
        self.mapping, self.manifest = Mapping("postgresql"), read_manifest(folder)
        self.schema, self.seconds = self.mapping.schema, {}
        if any(table.get("dropped") or table.get("derived") for table in self.mapping.tables):
            raise Refused("COPY takes the files as they are, so mapping/postgresql.json may not drop or derive columns")

    # ---- guards -------------------------------------------------------------------------------

    def guard(self, allow_large=False, replace=False, needs_empty=True):
        """Raises Refused unless the database is a marked, idle Nexus400 sandbox that has the expected schema."""
        run = self.session.run
        name, comment, version, role = run("select current_database(), shobj_description(oid, 'pg_database'), "
                                           "current_setting('server_version_num')::integer / 10000, current_setting('session_replication_role') "
                                           "from pg_database where datname = current_database()")[0]
        if name != self.database:
            raise Refused(f"psql is connected to {name}, not to {self.database}")
        if not is_sandbox(name, comment):
            raise Refused(f"Database {name} is not marked as a sandbox. Its name needs the word sandbox, or its owner sets the mark with: "
                          f"comment on database \"{name}\" is 'Nexus400 sandbox'")
        size = self.manifest["parameters"]["financialTransactions"]
        if size > SMALL and not allow_large:
            raise Refused(f"The data set has {size:,} transactions. Anything above {SMALL:,} needs --allow-large")
        if role != "origin":
            raise Refused(f"session_replication_role is {role}, so triggers would not run")
        self.report(f"Database {name} on PostgreSQL {version}, marked as a sandbox")
        if not run(f"select 1 from pg_namespace where nspname = {quoted(self.schema)}"):
            raise Refused(f"Schema {self.schema} does not exist. Start the server once with the sandbox profile, or apply its migrations")
        run(f"set search_path to {self.schema}; set time zone {quoted(ZONE)}")
        problems = self.mapping.drift(self._live_columns())
        if problems:
            raise Refused("The schema differs from mapping/postgresql.json:\n  " + "\n  ".join(problems))
        self.protection = self._protection()
        if needs_empty:
            self._check_state(replace)

    def _live_columns(self):
        live = {}
        rows = self.session.run(f"""
            select c.table_name, c.column_name, c.data_type, case when c.data_type = 'numeric' then c.numeric_scale end, c.is_nullable,
                   c.column_default is not null or c.is_identity = 'YES' or c.is_generated = 'ALWAYS'
            from information_schema.columns c
                     join information_schema.tables t on t.table_schema = c.table_schema and t.table_name = c.table_name
            where c.table_schema = {quoted(self.schema)} and t.table_type = 'BASE TABLE'
            order by c.table_name, c.ordinal_position""")
        for table, column, data_type, scale, nullable, has_default in rows:
            live.setdefault(table, {})[column] = data_type, int(scale) if scale else None, nullable == "YES", has_default == "t"
        return live

    def _protection(self):
        """Triggers and constraints of the schema. Refuses when one of them is missing, disabled or not validated."""
        inside = f"= {quoted(self.schema)}::regnamespace"
        triggers = self.session.run(f"""
            select t.tgname, c.relname, t.tgenabled from pg_trigger t join pg_class c on c.oid = t.tgrelid
            where c.relnamespace {inside} and not t.tgisinternal order by 1, 2""")
        disabled = [f"{table}.{name}" for name, table, state in triggers if state not in "OA"]
        missing = sorted(set(self.mapping.document["triggers"]) - {name for name, _, _ in triggers})
        if disabled or missing:
            raise Refused(f"Protection is incomplete. Disabled triggers: {disabled or 'none'}. Missing triggers: {missing or 'none'}")
        idle = self.session.value(f"""
            select (select count(*) from pg_trigger t join pg_class c on c.oid = t.tgrelid
                    where c.relnamespace {inside} and t.tgisinternal and t.tgenabled not in ('O', 'A'))
                 + (select count(*) from pg_constraint where connamespace {inside} and not convalidated)""")
        if idle != "0":
            raise Refused(f"{idle} constraints are disabled or not validated")
        constraints = self.session.run(f"select contype, count(*) from pg_constraint where connamespace {inside} group by contype order by 1")
        return triggers, constraints

    def describe_protection(self):
        triggers, constraints = self.protection
        kinds = {"c": "check", "f": "foreign key", "p": "primary key", "u": "unique", "t": "constraint trigger", "n": "not null"}
        self.report("Active during the load: " + ", ".join(f"{count} {kinds.get(kind, kind)}" for kind, count in constraints) + " constraints")
        for name, table, _ in triggers:
            self.report(f"  {name} on {table}: {self.mapping.document['triggers'].get(name, 'not described in the mapping')}")

    def _check_state(self, replace):
        # The kind of a session is hidden from anybody but its own user. Helpers of PostgreSQL have no user name.
        others = self.session.value("select count(*) from pg_stat_activity where datname = current_database() and pid <> pg_backend_pid() "
                                    "and usename is not null")
        if others != "0":
            raise Refused(f"{others} other sessions use the database. Stop the server first")
        if self._is_filled() and not replace:
            raise Refused("The database already holds a bank. --replace removes it and loads this data set instead")

    def _is_filled(self):
        return bool(self.session.run("select 1 from business_day union all select 1 from branch limit 1"))

    # ---- load ---------------------------------------------------------------------------------

    def load(self, password_hash=None):
        """Everything happens in one transaction that is committed only after the validation."""
        run = self.session.run
        run("begin")
        if run(f"select pg_try_advisory_xact_lock({SEEDING_LOCK})") != [["t"]]:
            raise Refused("A server is seeding the database")
        if self._is_filled():
            stored = run("select password_hash from app_user where user_id = 'OPER01'")
            password_hash = password_hash or (stored[0][0] if stored else None)
            with self._timed("remove"):
                run("select sandbox_truncate()")
        if not password_hash:
            self.report("No password hash is known, so nobody can sign in. See --password-hash")
        constants = {"password_hash": password_hash or "!"}
        rows = {file["name"].removesuffix(".csv"): file["rows"] for file in self.manifest["files"]}
        with self._timed("copy"):
            for table in self.mapping.tables:
                self._copy(table, constants, rows[table["name"]])
        with self._timed("constraints"):
            run("set constraints all immediate")
        self._finish_sequences()
        with self._timed("analyze"):
            run(f"analyze {', '.join(table['name'] for table in self.mapping.tables)}")
        self.validate()
        if self._protection() != self.protection:
            raise Refused("Triggers or constraints changed during the load")
        with self._timed("commit"):
            run("commit")

    def _copy(self, table, constants, expected):
        added = table.get("constants", {})
        suffix = "".join(',"' + constants[value].replace('"', '""') + '"' for value in added.values()).encode()
        started = time.monotonic()
        with (self.folder / f"{table['name']}.csv").open("rb") as file:
            next(file)
            rows = self.session.copy(table["name"], [*self.mapping.columns(table), *added], file, suffix)
        self.session.run("select 1")
        if rows != expected:
            raise Refused(f"{table['name']}.csv has {rows} rows, the manifest says {expected}")
        if rows >= 100_000:
            self.report(f"  {rows:>10,} rows into {table['name']} in {time.monotonic() - started:.1f} s")

    def _finish_sequences(self):
        numbers = self.manifest["sequences"]
        if set(numbers) != set(self.mapping.document["sequences"]):
            raise Refused("The sequences of the manifest and of the mapping differ")
        for key, sequence in self.mapping.document["sequences"].items():
            if numbers[key]:
                self.session.run(f"select setval({quoted(sequence)}, {numbers[key]})")
        parameters = self.manifest["parameters"]
        name = f"{parameters['profile']}-{parameters['seed']}"[:20]
        self.session.run(f"insert into sandbox_seed (name, last_journal_no) values ({quoted(name)}, {numbers['journal']})")

    # ---- validation ---------------------------------------------------------------------------

    def validate(self):
        """Compares the database with the manifest and runs sql/validate.sql on the read views."""
        with self._timed("validate"):
            problems = self._compare_counts() + self._compare_totals()
            checks = validation_statements()
            for name, statement in checks.items():
                found = self.session.value(statement)
                if found != "0":
                    problems.append(f"{name}: {found} problems")
        if problems:
            raise Refused("The validation failed, the load is rolled back:\n  " + "\n  ".join(problems))
        self.report(f"Validation passed: row counts, control totals per currency and GL code, {len(checks)} checks on the read views")

    def _compare_counts(self):
        names = {file["name"].removesuffix(".csv"): file["rows"] for file in self.manifest["files"]}
        found = self.session.run(" union all ".join(f"select {quoted(table['name'])}, count(*) from {table['name']}"
                                                    for table in self.mapping.tables))
        problems = [f"{name}: {count} rows, the manifest says {names[name]}" for name, count in found if int(count) != names[name]]
        by_code = {code: int(count) for code, count in self.session.run("select txn_code, count(*) from v_journal group by txn_code")}
        counts = self.manifest["counts"]
        wanted = Counter(counts["financialTransactionsByCode"]) + Counter(counts["technicalJournalsByCode"])
        return problems + ([] if by_code == dict(wanted) else ["journals per transaction code differ from the manifest"])

    def _compare_totals(self):
        found = self.session.run("select gl_code, currency, sum(debit_total), sum(credit_total), sum(debit_total) - sum(credit_total) "
                                 "from v_gl_movement group by gl_code, currency order by 1, 2")
        wanted = [[row[name] for name in ("glCode", "currency", "debits", "credits", "balance")]
                  for row in self.manifest["controlTotals"]["glAccounts"]]
        problems = [] if found == wanted else ["control totals per GL code differ from the manifest"]
        found = self.session.run("select currency, sum(debit_total), sum(credit_total) from v_gl_movement group by currency order by 1")
        wanted = [[currency, row["debits"], row["credits"]] for currency, row in sorted(self.manifest["controlTotals"]["currencies"].items())]
        return problems + ([] if found == wanted else ["control totals per currency differ from the manifest"])

    # ---- measurement --------------------------------------------------------------------------

    def vacuum(self):
        """Not part of the transaction. Spares the first readers the work of marking rows as visible."""
        with self._timed("vacuum"):
            for table in self.mapping.tables:
                self.session.run(f"vacuum {table['name']}")

    def measurements(self):
        size = int(self.session.value("select pg_database_size(current_database())"))
        return {"databaseBytes": size, "seconds": {name: round(seconds, 2) for name, seconds in self.seconds.items()}}

    def _timed(self, name):
        return Timer(self.seconds, name)


class Timer:
    def __init__(self, seconds, name):
        self.seconds, self.name = seconds, name

    def __enter__(self):
        self.started = time.monotonic()

    def __exit__(self, *_):
        self.seconds[self.name] = time.monotonic() - self.started
