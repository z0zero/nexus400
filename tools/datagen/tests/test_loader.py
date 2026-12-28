"""Guards, mapping and plan of the loaders. No database is needed: a stand-in answers the questions of the guards."""
import os
import unittest
from pathlib import Path

import load_postgres
import prepare_db2i
from nxload.plan import plan_lines
from nxload.postgres import PostgresLoader, Refused, check_files, is_sandbox, read_manifest, validation_statements
from nxload.target import Mapping, schema_of_sources

from .support import TOOL, WORK, changed_copy, data_set, run

NATIVE_SOURCES = Path(os.environ.get("NEXUS_NATIVE_DDL", TOOL.parents[1] / "native/ibmi/qsqlsrc"))
TYPES = {"money": 2, "signed": 2, "accrual": 6, "rate": 6}


def fitting_schema(mapping):
    """A live schema exactly as the mapping expects it."""
    live = {name: {"anything": (mapping.types["text"][0], None, True, False)} for name in mapping.document["not_loaded"]}
    for table in mapping.tables:
        columns = live[table["name"]] = {}
        for target, _, definition in mapping.fields(table):
            columns[target] = mapping.types[definition["type"]][0], TYPES.get(definition["type"]), bool(definition.get("nullable")), False
        for target in (*table.get("constants", {}), *table.get("derived", {})):
            columns[target] = mapping.types["text"][0], None, False, False
        for target in table.get("not_loaded", {}):
            columns[target] = mapping.types["text"][0], None, True, False
    return live


class StandIn:
    """Answers the statements of the guards in order and remembers every statement."""

    def __init__(self, name="nexus400_sandbox", comment="", role="origin"):
        self.identity, self.statements = [name, comment, "17", role], []

    def run(self, statement):
        self.statements.append(statement)
        return [self.identity] if "current_database()" in statement else []

    def value(self, statement):
        return self.run(statement)[0][0]


class Guards(unittest.TestCase):
    def loader(self, profile="demo", database="nexus400_sandbox", **identity):
        self.session = StandIn(**identity)
        return PostgresLoader(self.session, database, data_set(profile), report=lambda text: None)

    def test_only_the_word_sandbox_or_the_comment_marks_a_database(self):
        for name, comment in (("nexus400_sandbox", None), ("sandbox", ""), ("Sandbox-7", ""), ("bank", "Nexus400 sandbox"),
                              ("bank", "Local Nexus400 Sandbox of the team")):
            self.assertTrue(is_sandbox(name, comment), (name, comment))
        for name, comment in (("nexus400", ""), ("postgres", None), ("sandboxed", ""), ("production", "copy of a sandbox")):
            self.assertFalse(is_sandbox(name, comment), (name, comment))

    def assert_refused(self, message, loader, **options):
        with self.assertRaisesRegex(Refused, message):
            loader.guard(**options)
        self.assertFalse([statement for statement in self.session.statements if not statement.lstrip().startswith("select")],
                         "a refused load changes nothing")

    def test_an_unmarked_database_is_refused(self):
        self.assert_refused("not marked", self.loader(database="nexus400", name="nexus400"))

    def test_another_database_than_the_named_one_is_refused(self):
        self.assert_refused("connected to", self.loader(name="other_sandbox"))

    def test_more_than_small_needs_a_flag(self):
        loader = self.loader()
        loader.manifest["parameters"]["financialTransactions"] = 10_001
        self.assert_refused("--allow-large", loader)

    def test_disabled_triggers_are_refused(self):
        self.assert_refused("session_replication_role", self.loader(role="replica"))

    def test_changed_files_are_refused(self):
        folder = changed_copy(data_set("demo"), "load", {})
        manifest = read_manifest(folder)
        check_files(folder, manifest)
        with (folder / "customer.csv").open("a", encoding="utf-8") as file:
            file.write("x\n")
        with self.assertRaisesRegex(Refused, "customer.csv"):
            check_files(folder, manifest)

    def test_the_database_must_be_named(self):
        code, text = run(load_postgres.main, data_set("demo"))
        self.assertEqual(code, 2)
        self.assertIn("--database", text)


class MappingDrift(unittest.TestCase):
    def test_a_fitting_schema_has_no_drift(self):
        for name in ("postgresql", "db2i"):
            mapping = Mapping(name)
            self.assertEqual(mapping.drift(fitting_schema(mapping)), [])

    def test_every_kind_of_drift_is_named(self):
        mapping = Mapping("postgresql")

        def message(change):
            live = fitting_schema(mapping)
            change(live)
            return "; ".join(mapping.drift(live))
        text = mapping.types["text"][0], None, True, False
        cases = {
            "customer.phone does not exist": lambda live: live["customer"].pop("phone"),
            "customer.segment is new": lambda live: live["customer"].update(segment=text),
            "table customer does not exist": lambda live: live.pop("customer"),
            "table limits is new": lambda live: live.update(limits={"id": text}),
            "account.ledger_balance is numeric with 0 places": lambda live: live["account"].update(ledger_balance=("numeric", 0, False, False)),
            "account.closed_on does not accept null": lambda live: live["account"].update(closed_on=("date", None, False, False)),
            "journal.request_key is not loaded but needs a value": lambda live: live["journal"].update(request_key=(text[0], None, False, False)),
        }
        for wanted, change in cases.items():
            with self.subTest(wanted):
                self.assertIn(wanted, message(change))

    @unittest.skipUnless(NATIVE_SOURCES.is_dir(), "the native source tree is not part of this checkout")
    def test_the_db2_mapping_fits_the_native_sources(self):
        self.assertEqual(Mapping("db2i").drift(schema_of_sources(NATIVE_SOURCES)), [])


class Plan(unittest.TestCase):
    def test_the_plan_holds_every_table_guard_and_check(self):
        mapping = Mapping("db2i")
        lines = list(plan_lines(read_manifest(data_set("demo")), mapping, program_library="NEXUS400"))
        kinds = [line[0] for line in lines]
        self.assertEqual(kinds.count("table"), len(mapping.tables))
        self.assertEqual(kinds.count("check"), len(validation_statements()))
        self.assertEqual([line[1] for line in lines if line[0] == "table"][-1], "business_day", "an interrupted load leaves no open day")
        self.assertIn(["column", "reference", "text", "0", "NX", ""], lines)
        self.assertFalse([field for line in lines for field in line if "\n" in field or "\t" in field or "{schema}" in field])

    def test_missing_sources_are_reported(self):
        code, text = run(prepare_db2i.main, data_set("demo"), "--sources", WORK / "nowhere")
        self.assertEqual(code, 1)
        self.assertIn("--sources", text)
