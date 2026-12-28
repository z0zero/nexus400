"""Authority amounts, numbering, activity days and cash control, with figures worked out by hand."""
import hashlib
import json
import random
import unittest
from datetime import timedelta
from decimal import Decimal as D

from nxoracle import batch

from .test_bank import A, GIRO, JAKARTA, Session

LOAN, SURABAYA = "001700000001", "003410000001"


class AuthorityAmounts(unittest.TestCase):
    def setUp(self):
        self.session = Session()
        self.bank = self.session.bank

    def request(self, *command):
        """Amount and currency stored with the approval of a pending command."""
        pending = self.session.run(*command)
        self.assertEqual(pending["status"], "PENDING_APPROVAL")
        approval = self.bank.approvals[pending["approvalId"]]
        return approval.amount, approval.currency

    def test_repayment_counts_interest_and_penalty(self):
        # 73 days at 5 percent are exactly 1 percent. 49504950 + 495049.50 rounded up to 495050 = 50000000, the authority of a teller.
        for instalment, status in ((49504950, "POSTED"), (49504951, "PENDING_APPROVAL")):
            session = Session()
            row = session.bank.loans[LOAN].instalments[0]
            row.status, row.recognised, row.principal = "DUE", session.bank.today - timedelta(days=73), D(instalment) - row.interest
            result = session.run("LOAN_REPAY", "TELLER01", {"loanAccountNo": LOAN, "fromAccountNo": SURABAYA})
            self.assertEqual(result["status"], status)
        self.assertEqual([a.amount for a in session.bank.approvals.values()], [D(50000001)])

    def test_payoff_counts_every_part(self):
        # 28 days since the start: 12000000 * 12 * 28 / 36500 = 110465.75, so the total is 12110466. A loan officer has no authority.
        self.assertEqual(self.request("LOAN_PAYOFF", "LOANOFC01", {"loanAccountNo": LOAN, "fromAccountNo": GIRO}), (D(12110466), "IDR"))

    def test_till_difference_is_absolute(self):
        for counted in ("49999999.00", "150000001.00"):
            self.assertEqual(self.request("TILL_CLOSE", "TELLER01", {"countedAmount": counted}), (D(50000001), "IDR"))

    def test_reversal_leaves_out_interbranch_lines(self):
        transfer = self.session.run("TRANSFER_INTERNAL", "TELLER01", {"fromAccountNo": A, "toAccountNo": JAKARTA, "amount": "750000"})
        self.assertEqual(self.request("REVERSAL", "TELLER01", {"reference": transfer["reference"], "reason": "Test"}), (D(750000), "IDR"))

    def test_manual_journal_reversal_has_no_amount(self):
        lines = [{"branch": "001", "gl": gl, "currency": "IDR", "drCr": side, "amount": "700"} for gl, side in (("5900", "D"), ("2990", "C"))]
        entry = self.session.approve("FINANCE02", self.session.run("GL_JOURNAL", "FINANCE01", {"narrative": "Test", "lines": lines}))
        self.assertIsNone(self.request("REVERSAL", "FINANCE01", {"reference": entry["reference"], "reason": "Test"})[0])


class Rules(unittest.TestCase):
    def setUp(self):
        self.session = Session()
        self.bank = self.session.bank

    def test_activity_day_numbers(self):
        # The last transaction date is day 1, so day 360 lies 359 days later.
        account = self.bank.accounts[A]
        for days_later, status in ((359, "ACTIVE"), (360, "INACTIVE"), (1799, "INACTIVE"), (1800, "DORMANT")):
            account.status, account.last_activity = "ACTIVE", self.bank.today - timedelta(days=days_later)
            batch.dormancy(self.bank, None)
            self.assertEqual(account.status, status, days_later)

    def test_virtual_account_numbers_are_never_reused(self):
        numbers = [self.session.run("VA_OPEN", "CSR01", {"accountNo": A, "name": "Test"})["result"]["vaNo"]]
        self.session.run("VA_CLOSE", "CSR01", {"vaNo": numbers[0]})
        numbers.append(self.session.run("VA_OPEN", "CSR01", {"accountNo": A, "name": "Test"})["result"]["vaNo"])
        self.assertEqual(numbers, ["88001000000002", "88001000000003"])
        self.assertEqual([self.bank.next_virtual_account(b) for b in ("002", "003")], ["88002000000001", "88003000000002"])

    def test_fx_rate_limits(self):
        def outcome(buy, mid, sell):
            payload = {"currency": "USD", "rateDate": "2026-01-30", "buy": buy, "mid": mid, "sell": sell}
            return self.session.run("FX_RATE_SET", "FINANCE01", payload)["status"]
        for rates in (("0.000001", "0.000001", "0.000001"), ("16650", "16650.0", "16650.000000"), ("1", "1", "999999999.999999")):
            self.assertEqual(outcome(*rates), "PENDING_APPROVAL")
        for rates in (("0.0", "1", "1"), ("1", "1", "0.999999"), ("1", "1", "1.0000000"), ("1", "1", "1000000000"),
                      ("-1", "1", "1"), ("1.", "1", "1"), ("1e1", "11", "12")):
            self.assertEqual(outcome(*rates), "REJECTED")

    def test_dates_have_one_written_form(self):
        for day in ("20260130", "2026-W05-5", "2026-1-30", "2026-02-30"):
            result = self.session.run("BATCH_RUN", "OPER01", {"kind": "EOD", "businessDate": day})
            self.assertEqual(result["error"], "VALIDATION_FAILED", day)

    def test_a_fee_that_is_not_listed_is_zero(self):
        self.assertEqual([self.bank.fee("PAYROLL_LINE", c) for c in ("IDR", "USD")], [1000, 0])

    def test_seals_cover_every_record_once(self):
        self.session.run("TILL_CLOSE", "TELLER01", {"countedAmount": "100000000"})
        for kind, day in (("EOD", "2026-02-02"), ("SOD", "2026-02-02")):  # refused commands leave audit records as well
            self.session.run("BATCH_RUN", "OPER01", {"kind": kind, "businessDate": day})
        self.session.run("BATCH_RUN", "OPER01", {"kind": "EOD", "businessDate": "2026-01-30"})
        first = self.bank.sealed_records
        self.assertEqual(first, 3)
        for kind, day in (("EOM", "2026-01-30"), ("SOD", "2026-02-02"), ("EOD", "2026-02-02")):
            self.session.run("BATCH_RUN", "OPER01", {"kind": kind, "businessDate": day})
        self.assertEqual(self.bank.sealed_records, 6)
        content = self.bank.audit_seals[0][1] + json.dumps(self.bank.audit[first:6], sort_keys=True)
        self.assertEqual(self.bank.audit_seals[1][1], hashlib.sha256(content.encode()).hexdigest())


class CashControl(unittest.TestCase):
    def test_random_tills_never_overdraw_the_vault(self):
        # Vault, tills, shortage and overage of 001 always add up to the 2010000000 that the branch started with.
        for seed in range(5):
            chance, session = random.Random(seed), Session()
            bank = session.bank
            for _ in range(120):
                user = chance.choice(("TELLER01", "TELLER02", "HEADTLR01", "HEADTLR02"))
                till = bank.open_till(user)
                if till:
                    counted = max(bank.expected_cash(till) + chance.choice((0, 0, -chance.randint(1, 10**9), chance.randint(1, 10**8))), 0)
                    result = session.run("TILL_CLOSE", user, {"countedAmount": str(counted)})
                else:
                    result = session.run("TILL_OPEN", user, {"amount": str(chance.randint(1, 10**9))})
                if result["approvalId"]:
                    result = session.approve("BRMGR01", result)
                self.assertIn(result["error"], (None, "VAULT_INSUFFICIENT_CASH"))
                self.assertGreaterEqual(bank.gl["001", "1010", "IDR"], 0)
                self.assertEqual(sum(bank.gl["001", gl, "IDR"] for gl in ("1010", "1020", "5030", "4040")), 2010000000)
            self.assertEqual(session.failing_checks(), [])


if __name__ == "__main__":
    unittest.main()
