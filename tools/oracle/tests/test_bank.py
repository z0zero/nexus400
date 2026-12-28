"""Journal lines, product arithmetic and book balance on the seeded bank."""
import random
import unittest
from datetime import date
from decimal import Decimal as D

from nxoracle.bank import Line, Rejected
from nxoracle.engine import Oracle, split_fields

A, B, GIRO, JAKARTA = "001400000001", "001400000002", "001410000001", "002400000001"


class Session:
    """Small driver with generated request keys."""

    def __init__(self, overrides=None):
        self.oracle, self.count = Oracle(overrides), 0
        self.bank = self.oracle.bank

    def run(self, operation, actor, payload, channel="TELLER"):
        self.count += 1
        return self.oracle.execute(operation, actor, channel, f"test-key-{self.count}", payload)

    def approve(self, actor, pending):
        return self.run("APPROVE", actor, {"approvalId": pending["approvalId"]})

    def lines(self, result):
        return [tuple(e._replace(amount=str(e.amount.quantize(D("0.01"))))) for e in self.bank.by_reference[result["reference"]].lines]

    def failing_checks(self):
        return [c for c, r, _ in self.bank.reconcile() if r != "PASS"]


class JournalLines(unittest.TestCase):
    def setUp(self):
        self.session = Session()

    def test_interbranch_transfer(self):
        result = self.session.run("TRANSFER_INTERNAL", "TELLER01", {"fromAccountNo": A, "toAccountNo": JAKARTA, "amount": "750000.00"})
        self.assertEqual(self.session.lines(result), [
            ("001", "2010", A, "IDR", "D", "750000.00"), ("002", "2010", JAKARTA, "IDR", "C", "750000.00"),
            ("001", "1900", None, "IDR", "C", "750000.00"), ("002", "1900", None, "IDR", "D", "750000.00")])

    def test_customer_sells_euro(self):
        # 100.45 * 19450 = 1953752.50, rounded up to 1953753
        result = self.session.run("FX_DEAL", "TELLER01", {"fromAccountNo": "001420000003", "toAccountNo": A, "foreignAmount": "100.45"})
        self.assertEqual(result["result"]["idrAmount"], "1953753.00")
        self.assertEqual(self.session.lines(result), [
            ("001", "2010", "001420000003", "EUR", "D", "100.45"), ("000", "1300", None, "EUR", "C", "100.45"),
            ("000", "1310", None, "IDR", "D", "1953753.00"), ("001", "2010", A, "IDR", "C", "1953753.00"),
            ("000", "1900", None, "EUR", "D", "100.45"), ("000", "1900", None, "IDR", "C", "1953753.00"),
            ("001", "1900", None, "EUR", "C", "100.45"), ("001", "1900", None, "IDR", "D", "1953753.00")])

    def test_cross_branch_payroll_with_fee(self):
        pending = self.session.run("PAYROLL_BATCH", "BACKOFC01", {"fromAccountNo": GIRO, "batchName": "Test", "lines": [
            {"accountNo": A, "amount": "2000000.00"}, {"accountNo": JAKARTA, "amount": "3000000.00"}]})
        result = self.session.approve("BRMGR01", pending)
        self.assertEqual(self.session.lines(result), [
            ("001", "2020", GIRO, "IDR", "D", "5000000.00"), ("001", "2010", A, "IDR", "C", "2000000.00"),
            ("002", "2010", JAKARTA, "IDR", "C", "3000000.00"), ("001", "2020", GIRO, "IDR", "D", "2000.00"),
            ("001", "4010", None, "IDR", "C", "2000.00"), ("001", "1900", None, "IDR", "C", "3000000.00"),
            ("002", "1900", None, "IDR", "D", "3000000.00")])

    def test_till_shortage(self):
        result = self.session.run("TILL_CLOSE", "TELLER01", {"countedAmount": "99999000.00"})
        self.assertEqual(result["result"]["tillDifference"], "-1000.00")
        self.assertEqual(self.session.lines(result), [
            ("001", "1010", None, "IDR", "D", "99999000.00"), ("001", "5030", None, "IDR", "D", "1000.00"),
            ("001", "1020", None, "IDR", "C", "100000000.00")])

    def test_unbalanced_journal_is_refused(self):
        before = len(self.session.bank.journals)
        context = self.session.bank.journals[0]
        with self.assertRaisesRegex(Rejected, "UNBALANCED_JOURNAL"):
            self.session.bank.post(context, "GLJ", [Line("001", "1010", None, "IDR", "D", D(5)), Line("001", "2990", None, "IDR", "C", D(4))])
        self.assertEqual(len(self.session.bank.journals), before)

    def test_closed_seed_till_counts_as_seed_data(self):
        session = Session({"closeSeedTill": True})
        self.assertEqual(session.bank.gl["001", "1020", "IDR"], 0)
        self.assertEqual(session.bank.gl["001", "1010", "IDR"], D(2010000000))
        self.assertEqual(session.bank.seed_journals, len(session.bank.journals))
        self.assertEqual(session.failing_checks(), [])


class Products(unittest.TestCase):
    def test_accrual_accumulates_without_residue(self):
        # 1000000 * 0.5 / 36500 = 13.698630 a day. The running total 13.70, 27.40, 41.10 posts 14, 27, 41 and leaves no residue.
        session = Session({"businessDate": "2026-02-03"})
        session.run("TILL_CLOSE", "TELLER01", {"countedAmount": "100000000.00"})
        posted = []
        for day, following in (("2026-02-03", "2026-02-04"), ("2026-02-04", "2026-02-05"), ("2026-02-05", "2026-02-06")):
            self.assertEqual(session.run("BATCH_RUN", "OPER01", {"kind": "EOD", "businessDate": day})["status"], "COMPLETED")
            posted.append(int(session.bank.accounts["001400000005"].posted))
            session.run("BATCH_RUN", "OPER01", {"kind": "SOD", "businessDate": following})
        self.assertEqual(posted, [14, 27, 41])
        self.assertEqual(session.bank.accounts["001400000005"].accrued, D("41.095890"))
        self.assertEqual(session.failing_checks(), [])

    def test_exempt_boundary_and_foreign_tax(self):
        bank = Session().bank
        self.assertEqual(bank.interest_tax(D(1000), "IDR", D(7500000)), 0)
        self.assertEqual(bank.interest_tax(D(1000), "IDR", D(7500001)), 200)
        self.assertEqual(bank.interest_tax(D("0.03"), "USD", D(1)), D("0.01"))

    def test_tier_boundary(self):
        # 10000000 is in the 1.5 percent tier: 10000000 * 1.5 * 3 / 36500 = 1232.876712
        session = Session()
        session.run("TRANSFER_INTERNAL", "TELLER01", {"fromAccountNo": A, "toAccountNo": B, "amount": "2500000.00"})
        session.run("TILL_CLOSE", "TELLER01", {"countedAmount": "100000000.00"})
        session.run("BATCH_RUN", "OPER01", {"kind": "EOD", "businessDate": "2026-01-30"})
        self.assertEqual(session.bank.accounts[A].accrued, D("1232.876712"))

    def test_loan_disbursement_and_fee(self):
        session = Session()
        pending = session.run("LOAN_ORIGINATE", "LOANOFC01", {"cifNo": "0010000003", "productCode": "LN-ANN", "principal": "6000000.00",
                                                             "termMonths": 3, "settlementAccountNo": "001400000003"})
        result = session.approve("BRMGR01", pending)
        self.assertEqual(session.bank.loans[result["result"]["accountNo"]].payment, D("2040133"))
        self.assertEqual(session.bank.accounts["001400000003"].ledger, D(5600000 + 6000000 - 60000))


class Properties(unittest.TestCase):
    def test_random_postings_keep_the_books_balanced(self):
        for seed in range(5):
            chance, session = random.Random(seed), Session()
            bank = session.bank
            accounts = [a for a in bank.accounts.values() if a.kind in ("SAVINGS", "GIRO")]
            for _ in range(150):
                source, target = chance.choice(accounts), chance.choice(accounts)
                amount = str(chance.randint(1, 3000000)) if source.currency == "IDR" else f"{chance.uniform(0.01, 400):.2f}"
                deposits = sum(a.ledger for a in accounts if a.currency == source.currency)
                branch = {"001": "TELLER01", "002": "TELLER21", "003": "TELLER31"}[source.branch]
                result = session.run("TRANSFER_INTERNAL", branch, {"fromAccountNo": source.no, "toAccountNo": target.no, "amount": amount})
                self.assertIn(result["status"], ("POSTED", "REJECTED"))
                self.assertEqual(sum(a.ledger for a in accounts if a.currency == source.currency), deposits)
                self.assertGreaterEqual(min(bank.available(a) for a in accounts), 0)
            self.assertGreater(len(bank.journals), 40)
            self.assertEqual(session.failing_checks(), [])

    def test_random_days_reconcile_and_close(self):
        for seed in range(3):
            chance, session = random.Random(seed), Session()
            bank = session.bank
            for _ in range(8):
                if not bank.open_till("TELLER01"):
                    session.run("TILL_OPEN", "TELLER01", {"amount": "20000000"})
                for _ in range(20):
                    self._random_command(chance, session)
                self.assertEqual(session.failing_checks(), [])
                cash = bank.expected_cash(bank.open_till("TELLER01")) + chance.choice((0, 0, -1000, 500))
                session.run("TILL_CLOSE", "TELLER01", {"countedAmount": str(cash)})
                today, following = bank.today, bank.calendar.next(bank.today)
                for kind in ("EOD", "EOM") if bank.calendar.is_month_end(today) else ("EOD",):
                    self.assertEqual(session.run("BATCH_RUN", "OPER01", {"kind": kind, "businessDate": str(today)})["status"], "COMPLETED")
                self.assertEqual(session.run("BATCH_RUN", "OPER01", {"kind": "SOD", "businessDate": str(following)})["status"], "COMPLETED")
                self.assertEqual(session.failing_checks(), [])
            self.assertGreater(bank.today, date(2026, 2, 9))

    @staticmethod
    def _random_command(chance, session):
        account = chance.choice([A, B, "001400000003", GIRO, "001400000005"])
        amount = str(chance.randint(1, 4000000))
        choice = chance.randrange(6)
        if choice == 0:
            session.run("CASH_DEPOSIT", "TELLER01", {"accountNo": account, "amount": amount})
        elif choice == 1:
            session.run("CASH_WITHDRAWAL", "TELLER01", {"accountNo": account, "amount": amount})
        elif choice == 2:
            session.run("BILL_PAYMENT", "TELLER01", {"billerCode": "PWR01", "billReference": "T", "fromAccountNo": account, "amount": amount})
        elif choice == 3:
            session.run("FX_DEAL", "TELLER01", {"fromAccountNo": account, "toAccountNo": "001420000001", "foreignAmount": f"{chance.uniform(1, 90):.2f}"})
        elif choice == 4:
            suffix = chance.choice(("001", "888", "999"))
            session.run("EXTERNAL_TRANSFER", "TELLER01", {"rail": "BIFAST", "fromAccountNo": account, "toBank": "X", "toAccountNo": "7700" + suffix,
                                                         "beneficiaryName": "X", "amount": amount})
        else:
            posted = [j.reference for j in session.bank.journals if j.maker == "TELLER01"]
            pending = session.run("REVERSAL", "TELLER01", {"reference": chance.choice(posted), "reason": "Test"})
            if pending["approvalId"]:
                session.approve("HEADTLR01", pending)


class Shape(unittest.TestCase):
    def test_list_fields(self):
        self.assertEqual(split_fields("branch:ref,drCr:enum(D,C),amount:money"), ["branch:ref", "drCr:enum(D,C)", "amount:money"])


if __name__ == "__main__":
    unittest.main()
