"""The verifier accepts the generated profiles and finds what a test changes in them."""
import unittest
from decimal import Decimal

import verify

from .support import WORK, changed_copy, data_set, findings, run


def money(value):
    return f"{Decimal(value):.2f}"


def journal_of(rows, code, position=0):
    """The number of a journal with the code, taken from journal.csv."""
    return [row["journal_no"] for row in rows if row["txn_code"] == code][position]


class Invariants(unittest.TestCase):
    def test_demo_small_and_other_shapes_have_no_findings(self):
        shapes = (("demo",), ("demo", "--seed=7"), ("demo", "--open-tills"), ("small",),
                  ("stress", "--customers=777", "--accounts=1111", "--transactions=8888", "--yes"),
                  ("stress", "--customers=60", "--accounts=300", "--transactions=1800", "--yes"))
        for shape in shapes:
            with self.subTest(shape=shape):
                self.assertEqual(findings(data_set(*shape)), {})

    def test_the_command_line_says_passed_or_failed(self):
        self.assertEqual(run(verify.main, data_set("demo"))[0], 0)
        folder = changed_copy(data_set("demo"), "command-line", {"journal": lambda rows: rows[:-1]})
        code, text = run(verify.main, folder)
        self.assertEqual(code, 1)
        self.assertIn("FAILED", text)
        self.assertEqual(run(verify.main, WORK / "missing")[0], 2)


class Mutations(unittest.TestCase):
    """Sizes and digests in the manifest fit the changed files, so the content alone gives the change away."""

    def transfer(self):
        from .support import rows
        return journal_of(rows(data_set("demo"), "journal"), "TRF", 20)

    def assert_found(self, name, changes, *checks):
        found = findings(changed_copy(data_set("demo"), name, changes))
        self.assertNotIn("FILES", found, "the digests were renewed")
        for check in checks:
            self.assertIn(check, found, f"found only {found}")

    def test_changed_amount_of_one_line(self):
        number = self.transfer()

        def change(rows):
            line = next(row for row in rows if row["journal_no"] == number)
            line["amount"] = money(Decimal(line["amount"]) + 1000)
            return rows
        self.assert_found("amount", {"journal_line": change}, "BALANCED", "BALANCE_CHAIN", "CONTROL_TOTALS")

    def test_changed_amount_of_a_whole_journal(self):
        """Header and both sides agree and the journal balances, but the balances no longer follow."""
        number = self.transfer()

        def change(rows):
            for row in rows:
                if row["journal_no"] == number:
                    row["amount"] = money(Decimal(row["amount"]) + 1000)
            return rows
        self.assert_found("journal", {"journal": change, "journal_line": change}, "BALANCE_CHAIN", "SNAPSHOTS")

    def test_missing_line(self):
        number = self.transfer()

        def change(rows):
            rows.remove(next(row for row in rows if row["journal_no"] == number))
            return rows
        self.assert_found("line", {"journal_line": change}, "BALANCED")

    def test_missing_journal(self):
        number = self.transfer()

        def change(rows):
            return [row for row in rows if row["journal_no"] != number]
        self.assert_found("gap", {"journal": change, "journal_line": change}, "COUNTS", "JOURNAL", "BALANCE_CHAIN")

    def test_broken_balance_chain(self):
        number = self.transfer()

        def change(rows):
            line = next(row for row in rows if row["journal_no"] == number)
            line["balance_after"] = money(Decimal(line["balance_after"]) + 1)
            return rows
        found = findings(changed_copy(data_set("demo"), "chain", {"journal_line": change}))
        self.assertIn("BALANCE_CHAIN", found)

    def test_changes_outside_the_journal(self):
        def first(**values):
            def change(rows):
                rows[0].update(values)
                return rows
            return change

        def scaled(column, amount, where=lambda row: True):
            def change(rows):
                row = next(row for row in rows if row[column] and where(row))
                row[column] = money(Decimal(row[column]) + amount)
                return rows
            return change

        def dropped(rows):
            return rows[1:]

        def worded(code, narrative):
            def change(rows):
                next(row for row in rows if row["txn_code"] == code)["narrative"] = narrative
                return rows
            return change

        def sourced(reference):
            def change(rows):
                next(row for row in rows if row["type"] == "CASH_DIFFERENCE")["source_ref"] = reference
                return rows
            return change

        cases = {
            "account balance": ("account", scaled("ledger_balance", 5, lambda row: row["status"] == "ACTIVE"), "CLOSING_STATE"),
            "accrued interest": ("account", scaled("accrued_posted", 1, lambda row: Decimal(row["accrued_posted"]) > 0), "CLOSING_STATE"),
            "snapshot": ("gl_snapshot", scaled("closing_balance", 1), "SNAPSHOTS"),
            "accrual row": ("interest_accrual", scaled("posted_delta", 1), "ACCRUALS"),
            "accrual missing": ("interest_accrual", dropped, "ACCRUALS"),
            "capitalisation": ("interest_capitalisation", scaled("tax", 1), "CAPITALISATION"),
            "fee": ("monthly_fee", scaled("amount", 1), "FEES"),
            "instalment": ("loan_instalment", scaled("interest", 1), "LOANS"),
            "seed deposit": ("term_deposit", scaled("principal", 1), "REFERENCE_DATA"),
            "term deposit": ("term_deposit", scaled("principal", 1, lambda row: int(row["account_no"][6:]) > 1), "TERM_DEPOSITS"),
            "loan": ("loan", scaled("payment", 1, lambda row: int(row["account_no"][6:]) > 1), "LOANS"),
            "hold": ("account_hold", dropped, "COUNTS"),
            "last hold": ("account_hold", lambda rows: rows[:-1], "COUNTS"),
            "order": ("payment_order", scaled("fee", 1), "RAILS"),
            "suspense": ("suspense_item", scaled("amount", 1), "SUSPENSE"),
            "till": ("till", scaled("cash_in", 1), "TILLS"),
            "risk flag": ("risk_flag", dropped, "RISK_FLAGS"),
            "exception": ("exception_item", dropped, "EXCEPTIONS"),
            "approval": ("approval", first(checker="BRMGR01", maker="TELLER02"), "MAKER_CHECKER"),
            "journals of a batch step": ("batch_step", first(journal_count="7"), "BATCHES"),
            "records of a batch step": ("batch_step", first(item_count="0"), "BATCHES"),
            "narrative of a batch": ("journal", worded("ACS", "Interest of the day"), "NARRATIVES"),
            "narrative of a transfer": ("journal", worded("TRF", ""), "NARRATIVES"),
            "narrative of a rail answer": ("journal", worded("EXS", "Settled"), "NARRATIVES"),
            "source of a cash difference": ("exception_item", sourced("TL1"), "EXCEPTIONS"),
            "reconciliation": ("recon_check", first(difference="1.00"), "BATCHES"),
            "e-mail address": ("customer", first(email="someone@example.com"), "MASTER_DATA"),
            "staff": ("app_user", first(role_code="AUDITOR"), "REFERENCE_DATA"),
            "number series": ("number_series", first(last_number="1"), "MASTER_DATA"),
        }
        for name, (table, change, check) in cases.items():
            with self.subTest(name):
                found = findings(changed_copy(data_set("demo"), name.replace(" ", "-"), {table: change}))
                self.assertIn(check, found)

    def test_changed_bytes(self):
        """Without new digests the first check already fails."""
        import shutil
        folder = WORK / "bytes"
        shutil.copytree(data_set("demo"), folder)
        path = folder / "customer.csv"
        path.write_bytes(path.read_bytes().replace(b"LOW", b"HIGH", 1))
        self.assertIn("FILES", findings(folder))

    def test_damaged_data_end_in_findings(self):
        """References to nothing and unreadable values are reported, whatever the row."""
        cases = {"unknown account": ("journal_line", 5, "account_no", "009999999999"), "text for a number": ("journal", 400, "amount", "many"),
                 "unknown code": ("journal", 900, "txn_code", "XXX"), "unknown customer": ("account", 60, "cif_no", "0010009999"),
                 "unknown product": ("account", 60, "product_code", "NONE"), "bad date": ("loan", 2, "start_date", "2025-02-30")}
        for name, (table, position, column, value) in cases.items():
            def change(rows):
                row = next(row for row in rows[position:] if row[column])
                row[column] = value
                return rows
            with self.subTest(name):
                self.assertTrue(findings(changed_copy(data_set("demo"), name.replace(" ", "_"), {table: change})))
