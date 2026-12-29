"""The next batches run on a loaded data set, shown with the independent oracle of tools/oracle."""
import json
import sys
import unittest
from datetime import date
from types import SimpleNamespace as Record

from .support import TOOL, data_set, rows

sys.path.insert(0, str(TOOL.parent / "oracle"))

from nxoracle import batch  # noqa: E402
from nxoracle.bank import Bank, Line  # noqa: E402
from nxoracle.money import D  # noqa: E402

RECONCILIATION = ["TRIAL_BALANCE", "INTERBRANCH", "SUBLEDGER", "TILL", "INTEREST_PAYABLE", "LOAN_INTEREST", "CLEARING", "SUSPENSE"]


def day(text):
    return date.fromisoformat(text) if text else None


def loaded_bank(folder):
    """An oracle bank whose seeded state is replaced by the data set. The balances come from the journals."""
    bank = Bank()
    for state in (bank.customers, bank.accounts, bank.deposits, bank.loans, bank.tills, bank.gl, bank.journals, bank.by_reference):
        state.clear()
    for row in rows(folder, "customer"):
        bank.customers[row["cif_no"]] = Record(no=row["cif_no"], branch=row["branch_code"], name=row["name"], risk=row["risk_rating"],
                                               status=row["status"])
    for row in rows(folder, "account"):
        account = bank.new_account(row["account_no"], row["cif_no"], row["product_code"], row["currency"], day(row["opened_on"]))
        account.restriction, account.accrued, account.posted = row["restriction"], D(row["accrued_interest"]), D(row["accrued_posted"])
        account.status, account.last_activity, account.reactivated = row["status"], day(row["last_customer_txn_on"]), day(row["reactivated_on"])
    for row in rows(folder, "term_deposit"):
        bank.deposits[row["account_no"]] = Record(
            no=row["account_no"], linked=row["linked_account_no"], principal=D(row["principal"]), rate=D(row["rate"]),
            start=day(row["start_date"]), maturity=day(row["maturity_date"]), instruction=row["instruction"], status=row["status"])
    for row in rows(folder, "loan"):
        bank.loans[row["account_no"]] = Record(
            no=row["account_no"], settlement=row["settlement_account_no"], rate=D(row["rate"]), penalty_rate=D(row["penalty_rate"]),
            start=day(row["start_date"]), payment=D(row["payment"]), status=row["status"], instalments=[])
    for row in rows(folder, "loan_instalment"):
        bank.loans[row["account_no"]].instalments.append(Record(
            number=int(row["instalment_no"]), due=day(row["due_date"]), principal=D(row["principal"]), interest=D(row["interest"]),
            status=row["status"], recognised=day(row["recognised_on"])))
    for row in rows(folder, "account_hold"):
        bank.holds[row["hold_id"]] = Record(account=row["account_no"], amount=D(row["amount"]), status=row["status"])
    for row in rows(folder, "payment_order"):
        bank.orders[row["order_id"]] = Record(id=row["order_id"], amount=D(row["amount"]), status=row["status"])
    for row in rows(folder, "suspense_item"):
        bank.suspense[row["suspense_id"]] = Record(amount=D(row["amount"]), status=row["status"])
    for row in rows(folder, "approval"):
        bank.approvals[row["approval_id"]] = Record(status=row["status"])
    for row in rows(folder, "till"):
        till = bank.new_till(row["user_id"], row["branch_code"], D(row["opening_amount"]))
        till.cash_in, till.cash_out, till.status = D(row["cash_in"]), D(row["cash_out"]), row["status"]
    lines = {}
    for row in rows(folder, "journal_line"):
        lines.setdefault(row["journal_no"], []).append(Line(row["branch_code"], row["gl_code"], row["account_no"] or None, row["currency"],
                                                            row["dr_cr"], D(row["amount"])))
    for row in rows(folder, "journal"):
        bank._store(Record(reference=f"NX{row['journal_no']}", code=row["txn_code"], date=day(row["business_date"]), origin=row["origin_branch"],
                           maker=row["maker"], checker=row["checker"] or None, channel=row["channel"], reversal_of=None, till=None,
                           lines=lines[row["journal_no"]]))
    bank.next_reference = len(bank.journals) + 1
    return bank


class NextBatch(unittest.TestCase):
    def run_batch(self, bank, kind, business_date):
        command = Record(payload={"kind": kind, "businessDate": business_date})
        self.assertEqual(batch.prepare(bank, command)()["status"], "COMPLETED")

    def test_the_month_can_be_closed_and_the_next_day_opened(self):
        for profile in ("demo", "small"):
            with self.subTest(profile=profile):
                folder = data_set(profile)
                bank = loaded_bank(folder)
                balances = {row["account_no"]: D(row["ledger_balance"]) for row in rows(folder, "account")}
                self.assertEqual({number: account.ledger for number, account in bank.accounts.items()}, balances)
                self.assertEqual([(check, result) for check, result, _ in bank.reconcile()], [(check, "PASS") for check in RECONCILIATION])
                before = len(bank.journals)
                self.run_batch(bank, "EOD", "2026-01-30")
                self.run_batch(bank, "EOM", "2026-01-30")
                self.run_batch(bank, "SOD", "2026-02-02")
                self.assertEqual((bank.today, bank.day_state), (date(2026, 2, 2), "OPEN"))
                codes = {journal.code for journal in bank.journals[before:]}
                self.assertLessEqual({"ACS", "ACT", "INC", "FEE", "TDM", "LNI"}, codes)
                self.assertEqual({result for _, result, _ in bank.reconcile()}, {"PASS"})
                self.assertTrue(all(account.ledger >= 0 for account in bank.accounts.values()))

    def test_the_seed_values_of_the_oracle_and_of_the_data_set_agree(self):
        """The core seed inside the data set gives the state the oracle loads on its own."""
        seeded, loaded = Bank(), loaded_bank(data_set("demo"))
        for number, account in seeded.accounts.items():
            wanted, found = ({key: value for key, value in vars(item).items()} for item in (account, loaded.accounts[number]))
            self.assertEqual(json.dumps(found, default=str), json.dumps(wanted, default=str))
