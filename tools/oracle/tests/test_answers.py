"""What an answer tells its caller: the field to correct, the business date, the result fields, the narrative and the counts."""
import unittest
from decimal import Decimal as D

from .test_bank import A, GIRO, Session
from .test_controls import rail_order

B = "001400000002"
TRANSFER = {"fromAccountNo": A, "toAccountNo": B, "amount": "1000"}


class ErrorField(unittest.TestCase):
    def setUp(self):
        self.session = Session()

    def field(self, *command, **options):
        return self.session.run(*command, **options)["field"]

    def test_unknown_fields_come_first_and_amounts_last(self):
        wrong = {"toAccountNo": 5, "amount": "x", "note": "?"}
        self.assertEqual(self.field("TRANSFER_INTERNAL", "TELLER01", wrong), "note")
        del wrong["note"]
        self.assertEqual(self.field("TRANSFER_INTERNAL", "TELLER01", wrong), "fromAccountNo")
        wrong["fromAccountNo"] = A
        self.assertEqual(self.field("TRANSFER_INTERNAL", "TELLER01", wrong), "toAccountNo")
        wrong["toAccountNo"] = B
        self.assertEqual(self.field("TRANSFER_INTERNAL", "TELLER01", wrong), "amount")

    def test_an_unknown_name_is_repeated_only_when_it_is_harmless(self):
        for name, field in (("a" * 40, "a" * 40), ("a" * 41, None), ("<b>", None), ("", None)):
            self.assertEqual(self.field("TRANSFER_INTERNAL", "TELLER01", {**TRANSFER, name: "x"}), field)

    def test_a_list_field_carries_its_index(self):
        lines = [{"accountNo": A, "amount": "1000"}, {"accountNo": "001499999999", "amount": "0.5"}]
        payroll = {"fromAccountNo": GIRO, "batchName": "Test", "lines": lines}
        self.assertEqual(self.field("PAYROLL_BATCH", "BACKOFC01", payroll), "lines[1].accountNo")
        lines[1]["accountNo"] = B
        self.assertEqual(self.field("PAYROLL_BATCH", "BACKOFC01", payroll), "lines[1].amount")
        del lines[0]["amount"]
        self.assertEqual(self.field("PAYROLL_BATCH", "BACKOFC01", payroll), "lines[0].amount")

    def test_a_decision_names_the_approval_or_the_field_of_the_request(self):
        close = self.session.run("ACCOUNT_CLOSE", "CSR01", {"accountNo": "001400000005", "payoutAccountNo": A, "reason": "Test"})
        decision = {"approvalId": close["approvalId"]}
        self.assertEqual(self.field("APPROVE", "HEADTLR01", decision), "approvalId")
        self.session.bank.accounts[A].restriction = "CREDIT"
        self.assertEqual(self.field("APPROVE", "BRMGR01", decision), "payoutAccountNo")

    def test_no_field_is_named_when_none_is_to_blame(self):
        self.assertIsNone(self.field("TILL_OPEN", "TELLER01", {"amount": "1"}))
        self.assertIsNone(self.field("BATCH_RUN", "OPER01", {"kind": "EOD", "businessDate": "2026-01-30"}))
        self.assertIsNone(self.field("BATCH_RUN", "TELLER01", {"kind": "EOD", "businessDate": "2026-01-30"}))


class Envelope(unittest.TestCase):
    def setUp(self):
        self.session = Session()
        self.bank = self.session.bank

    def batch(self, kind, date, **fault):
        return self.session.run("BATCH_RUN", "OPER01", {"kind": kind, "businessDate": date, **fault})

    def test_a_start_of_day_carries_the_day_it_opens(self):
        self.bank.today = self.bank.calendar.next(self.bank.today)
        self.assertEqual(str(self.bank.today), "2026-02-02")
        self.session.run("TILL_CLOSE", "TELLER01", {"countedAmount": "100000000"})
        self.assertEqual(self.batch("EOD", "2026-02-02")["businessDate"], "2026-02-02")
        self.assertEqual(self.batch("SOD", "2026-02-03", failAtStep="PRECHECK")["businessDate"], "2026-02-03")
        self.assertEqual(self.bank.audit[-1]["business_date"], "2026-02-03")
        self.assertEqual(self.batch("EOD", "2026-02-03")["businessDate"], "2026-02-02")
        self.assertEqual(self.bank.audit[-1]["business_date"], "2026-02-02")

    def test_a_malformed_key_is_not_recorded(self):
        self.session.oracle.execute("TRANSFER_INTERNAL", "TELLER01", "TELLER", "bad key!", TRANSFER)
        self.assertIsNone(self.bank.audit[-1]["request_key"])

    def test_a_failed_run_returns_every_step(self):
        self.session.run("TILL_CLOSE", "TELLER01", {"countedAmount": "100000000"})
        steps = self.batch("EOD", "2026-01-30", failAtStep="SAVINGS_ACCRUAL")["result"]["steps"]
        self.assertEqual([s["status"] for s in steps], ["COMPLETED"] * 3 + ["FAILED"] + ["PENDING"] * 6)


class Records(unittest.TestCase):
    def setUp(self):
        self.session = Session()
        self.bank = self.session.bank

    def test_the_journals_of_an_order_repeat_its_narrative(self):
        self.session.run("EXTERNAL_TRANSFER", "TELLER01", {**rail_order("999"), "beneficiaryName": "Rani Kartika"})
        self.assertEqual([(j.code, j.narrative) for j in self.bank.journals[-2:]], [("EXO", "Rani Kartika"), ("REV", "Rani Kartika")])

    def test_a_transfer_without_a_narrative_has_none(self):
        self.session.run("TRANSFER_INTERNAL", "TELLER01", TRANSFER)
        self.assertIsNone(self.bank.journals[-1].narrative)

    def test_the_precheck_counts_the_day_and_the_orders_it_sweeps(self):
        for _ in range(2):
            self.session.run("EXTERNAL_TRANSFER", "TELLER01", rail_order("001"), fault="AFTER_OUTGOING_COMMIT")
        self.session.run("TILL_CLOSE", "TELLER01", {"countedAmount": "100000000"})
        steps = self.session.run("BATCH_RUN", "OPER01", {"kind": "EOD", "businessDate": "2026-01-30"})["result"]["steps"]
        self.assertEqual((steps[0]["step"], steps[0]["itemCount"]), ("PRECHECK", 3))

    def test_a_structuring_flag_has_the_total_of_the_day(self):
        for _ in range(3):
            pending = self.session.run("CASH_DEPOSIT", "TELLER01", {"accountNo": A, "amount": "200000000"})
            self.session.approve("BRMGR01", pending)
        flags = [(f.rule, f.amount) for f in self.bank.risk_flags.values()]
        self.assertEqual(flags, [("R02_STRUCTURING", D(600000000))])


if __name__ == "__main__":
    unittest.main()
