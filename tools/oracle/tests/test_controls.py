"""Authority amounts, numbering, activity days and cash control, with figures worked out by hand."""
import hashlib
import random
import unittest
from datetime import timedelta
from decimal import Decimal as D

from nxoracle import batch

from .test_bank import A, GIRO, JAKARTA, Session

LOAN, SURABAYA = "001700000001", "003410000001"
VAULT_KEY = ("001", "1010", "IDR")


def manual_entry(side, amount, branch="001", currency="IDR"):
    """Payload of a manual journal that debits or credits the vault against suspense."""
    lines = [{"branch": branch, "gl": gl, "currency": currency, "drCr": s, "amount": amount}
             for gl, s in (("1010", side), ("2990", "C" if side == "D" else "D"))]
    return {"narrative": "Test", "lines": lines}


def rail_order(suffix, amount="1000000"):
    return {"rail": "BIFAST", "fromAccountNo": A, "toBank": "Test", "toAccountNo": f"7700000{suffix}", "beneficiaryName": "Test", "amount": amount}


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
        # 28 days since the start: 12000000 * 12 * 28 / 36500 = 110465.75, so the total is 12110466.
        self.bank.authority["IDR"]["LOAN_OFFICER"] = "12110465"
        self.assertEqual(self.request("LOAN_PAYOFF", "LOANOFC01", {"loanAccountNo": LOAN, "fromAccountNo": GIRO}), (D(12110466), "IDR"))

    def test_till_difference_is_absolute(self):
        for counted in ("49999999.00", "150000001.00"):
            self.assertEqual(self.request("TILL_CLOSE", "TELLER01", {"countedAmount": counted}), (D(50000001), "IDR"))

    def test_closing_counts_the_payout(self):
        close = {"accountNo": "001400000005", "payoutAccountNo": A, "reason": "Test"}
        self.assertEqual(self.request("ACCOUNT_CLOSE", "CSR01", close), (D(1000000), "IDR"))

    def test_suspense_counts_only_when_an_account_is_credited(self):
        credit = {"rail": "RTGS", "toAccountNo": "001499999999", "amount": "300000000", "senderBank": "Test", "senderName": "Test"}
        item = self.session.run("INCOMING_CREDIT", "SVCCHNL", credit, channel="RAIL")["result"]["suspenseId"]
        for payload, amount in (({"action": "RETURN"}, None), ({"action": "CREDIT_ACCOUNT", "accountNo": A}, D(300000000))):
            self.assertEqual(self.request("SUSPENSE_RESOLVE", "BACKOFC01", {"suspenseId": item, **payload})[0], amount)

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
        text = batch.sealed_text(self.bank.audit_seals[0][1], self.bank.audit[first:6])
        self.assertEqual(self.bank.audit_seals[1][1], hashlib.sha256(text.encode()).hexdigest())
        self.assertEqual([line.split(",")[0] for line in text.split("\n")[1:]], ['{"audit_no":4', '{"audit_no":5', '{"audit_no":6'])

    def test_sealed_text_as_written_by_hand(self):
        records = [{"user_id": "TELLER01", "error_code": None, "audit_no": 1}, {"outcome": "POSTED", "audit_no": 2}]
        self.assertEqual(batch.sealed_text("", records), '\n{"audit_no":1,"user_id":"TELLER01"}\n{"audit_no":2,"outcome":"POSTED"}')
        self.assertEqual(batch.sealed_text("ab12", []), "ab12")

    def test_a_replay_adds_its_own_audit_record(self):
        payload = {"fromAccountNo": A, "toAccountNo": JAKARTA, "amount": "750000", "narrative": None}
        for _ in range(2):
            self.session.oracle.execute("TRANSFER_INTERNAL", "TELLER01", "TELLER", "same-key", payload)
        first, second = self.bank.audit
        self.assertEqual([first["replayed"], second["replayed"]], ["N", "Y"])
        self.assertNotEqual(first["correlation_id"], second["correlation_id"])
        for column in ("outcome", "reference", "request_key", "payload_digest"):
            self.assertEqual(first[column], second[column])
        plain = '{"amount":"750000","fromAccountNo":"001400000001","toAccountNo":"002400000001"}'
        self.assertEqual(first["payload_digest"], hashlib.sha256(plain.encode()).hexdigest())

    def test_the_keys_of_the_digest_are_in_code_point_order(self):
        self.session.oracle.execute("TRANSFER_INTERNAL", "TELLER01", "TELLER", "code-points", {"\U0001f33e": 1, "\ufffd": 2, "a": 3, "_": 4, "Z": 5, "aa": 6})
        written = '{"Z":5,"_":4,"a":3,"aa":6,"\ufffd":2,"\U0001f33e":1}'
        self.assertEqual(self.bank.audit[-1]["payload_digest"], hashlib.sha256(written.encode()).hexdigest())

    def test_half_of_a_surrogate_pair_is_refused_before_any_field_and_has_no_digest(self):
        for payload in ({"narrative": "x\ud83c"}, {"narrative": "\udf3e\ud83c"}, {"x\udf3e": None}, {"unknown": 1, "lines": [{"gl": "\ud83c"}]}):
            result = self.session.oracle.execute("TRANSFER_INTERNAL", "TELLER01", "TELLER", "surrogate-1", payload)
            self.assertEqual((result["error"], result["field"]), ("VALIDATION_FAILED", None))
            self.assertIsNone(self.bank.audit[-1]["payload_digest"])
        self.assertEqual(self.session.oracle.execute("TRANSFER_INTERNAL", "CSR01", "TELLER", "surrogate-1", payload)["error"], "FORBIDDEN")

    def test_an_unknown_channel_is_audited_as_none(self):
        payload = {"fromAccountNo": A, "toAccountNo": JAKARTA, "amount": "750000"}
        for channel in ("MOBILE", "FAX", None):
            self.assertEqual(self.session.oracle.execute("TRANSFER_INTERNAL", "TELLER01", channel, f"unknown-channel-{channel}", payload)["error"], "VALIDATION_FAILED")
        self.assertEqual([r["channel"] for r in self.bank.audit], ["MOBILE", "NONE", "NONE"])

    def test_vault_rule_of_manual_journals(self):
        # The vault holds 1910000000. Only the net credit per branch and currency counts.
        def outcome(payload):
            return self.session.run("GL_JOURNAL", "FINANCE01", payload)["error"]
        self.assertEqual(outcome(manual_entry("C", "1910000001")), "VAULT_INSUFFICIENT_CASH")
        self.assertIsNone(outcome(manual_entry("C", "1910000000")))
        both = {"narrative": "Test", "lines": manual_entry("C", "1910000001")["lines"] + manual_entry("D", "1")["lines"]}
        self.assertIsNone(outcome(both))
        both["lines"][2]["branch"] = "002"  # the debit of another branch does not help
        self.assertEqual(outcome(both), "VAULT_INSUFFICIENT_CASH")

    def test_vault_rule_when_a_manual_journal_is_reversed(self):
        entry = self.session.approve("FINANCE02", self.session.run("GL_JOURNAL", "FINANCE01", manual_entry("D", "500")))
        for cash, error in ((D(499), "VAULT_INSUFFICIENT_CASH"), (D(500), None)):
            self.bank.gl[VAULT_KEY] = cash
            result = self.session.run("REVERSAL", "FINANCE01", {"reference": entry["reference"], "reason": "Test"})
            self.assertEqual(result["error"], error)

    def test_till_differences_of_a_day_add_up(self):
        # 60000 short and 40000 over are exactly 100000. One more rupiah needs approval, and the next day starts at zero.
        def close(counted):
            return self.session.run("TILL_CLOSE", "TELLER01", {"countedAmount": str(counted)})
        self.assertEqual(close(99940000)["status"], "POSTED")
        for counted, status in ((40000, "POSTED"), (1, "PENDING_APPROVAL")):
            self.session.run("TILL_OPEN", "TELLER01", {"amount": "1000000"})
            result = close(1000000 + counted)
            self.assertEqual(result["status"], status)
        self.assertEqual(self.bank.approvals[result["approvalId"]].amount, 1)
        self.assertEqual(self.session.approve("HEADTLR01", result)["status"], "POSTED")
        self.session.run("TILL_OPEN", "TELLER01", {"amount": "1000000"})
        self.assertEqual(close(1000000)["status"], "POSTED")  # an exact closing never waits
        self.bank.today += timedelta(days=3)
        self.session.run("TILL_OPEN", "TELLER01", {"amount": "1000000"})
        self.assertEqual(close(1100000)["status"], "POSTED")

    def test_the_owner_of_a_till_does_not_decide_its_closing(self):
        self.session.run("TILL_OPEN", "HEADTLR01", {"amount": "1000000"})
        pending = self.session.run("TILL_CLOSE", "HEADTLR02", {"countedAmount": "999999", "tellerId": "HEADTLR01"})
        for user, error in (("HEADTLR01", "SELF_APPROVAL_FORBIDDEN"), ("HEADTLR02", "SELF_APPROVAL_FORBIDDEN"), ("BRMGR01", None)):
            self.assertEqual(self.session.approve(user, pending)["error"], error)

    def test_leading_zeros_do_not_change_a_request(self):
        command = ("TRANSFER_INTERNAL", "TELLER01", "TELLER", "zero-key", {"fromAccountNo": A, "toAccountNo": JAKARTA})
        results = [self.session.oracle.execute(*command[:4], {**command[4], "amount": a}) for a in ("750000", "000750000.00", "0750001")]
        self.assertEqual([(r["replayed"], r["error"]) for r in results], [(False, None), (True, None), (False, "IDEMPOTENCY_KEY_REUSED")])


class RailOrders(unittest.TestCase):
    def setUp(self):
        self.session = Session()
        self.bank = self.session.bank

    def order(self, actor, suffix):
        return self.session.run("EXTERNAL_TRANSFER", actor, rail_order(suffix))["result"]["orderId"]

    def resolve(self, order, outcome="REJECTED", maker="BACKOFC01", checker="BACKOFC02"):
        return self.session.approve(checker, self.session.run("ORDER_RESOLVE", maker, {"orderId": order, "outcome": outcome}))

    def test_a_contradicted_settlement_returns_everything(self):
        # EXO 1000000 and fee 2500 left the account at 11497500. REV of the EXS and REV of the EXO bring back 12500000.
        order = self.order("TELLER01", "001")
        refused = self.session.run("ORDER_RESOLVE", "BACKOFC01", {"orderId": order, "outcome": "REJECTED"})
        self.assertEqual(refused["error"], "ORDER_NOT_IN_DOUBT")
        item = self.bank.open_exception("RAIL_MISMATCH", order)
        refused = self.session.run("ORDER_RESOLVE", "BACKOFC01", {"orderId": order, "outcome": "SETTLED"})
        self.assertEqual(refused["error"], "ORDER_NOT_IN_DOUBT")
        outgoing, settlement = self.bank.journals[-2:]
        result = self.resolve(order)
        self.assertEqual([j.reversal_of for j in self.bank.journals[-2:]], [settlement.reference, outgoing.reference])
        self.assertEqual(result["reference"], self.bank.journals[-1].reference)
        self.assertEqual((self.bank.accounts[A].ledger, self.bank.orders[order].status), (D(12500000), "REJECTED"))
        self.assertEqual((self.bank.exceptions[item].status, self.session.failing_checks()), ("RESOLVED", []))

    def test_the_maker_of_an_order_takes_no_part(self):
        order = self.order("BACKOFC01", "888")
        self.assertEqual(self.session.run("ORDER_RESOLVE", "BACKOFC01", {"orderId": order, "outcome": "SETTLED"})["error"], "SELF_APPROVAL_FORBIDDEN")
        self.assertEqual(self.resolve(order, maker="BACKOFC02", checker="BACKOFC01")["error"], "SELF_APPROVAL_FORBIDDEN")

    def test_faults_leave_nothing_but_an_audit_record(self):
        command = ("EXTERNAL_TRANSFER", "TELLER01", "TELLER", "same-key", rail_order("001"))
        for fault in ("AFTER_DEBIT", "BEFORE_COMMIT"):
            result = self.session.oracle.execute(*command, fault=fault)
            self.assertEqual((result["status"], result["error"]), ("FAILED", "FAULT_INJECTED"))
        self.assertEqual((self.bank.accounts[A].ledger, len(self.bank.orders), len(self.bank.idempotency)), (D(12500000), 0, 0))
        self.assertEqual([r["outcome"] for r in self.bank.audit], ["FAILED", "FAILED"])
        self.assertEqual(self.session.oracle.execute(*command)["status"], "POSTED")
        # A replay and a refused command reach no fault point.
        self.assertTrue(self.session.oracle.execute(*command, fault="BEFORE_COMMIT")["replayed"])
        refused = self.session.oracle.execute(*command[:3], "other-key", rail_order("001", "90000000"), fault="AFTER_DEBIT")
        self.assertEqual(refused["error"], "INSUFFICIENT_FUNDS")

    def test_an_order_without_an_answer_waits_for_the_sweep(self):
        result = self.session.oracle.execute("EXTERNAL_TRANSFER", "TELLER01", "TELLER", "sent-key", rail_order("001"), fault="AFTER_OUTGOING_COMMIT")
        order = self.bank.orders[result["result"]["orderId"]]
        self.assertEqual((result["status"], order.status, len(self.bank.exceptions)), ("POSTED", "SENT", 0))
        batch.eod_precheck(self.bank, None)
        self.assertEqual((order.status, [(e.type, e.source) for e in self.bank.exceptions.values()]), ("IN_DOUBT", [("RAIL_TIMEOUT", order.id)]))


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
