"""Checks one journal of the day against the operation it comes from (SPEC sections 3, 5 and 7).

Each method reads the parameters of the operation from the journal, rebuilds the business lines the contract asks for and changes the state.
"""
import json
from datetime import date

from .files import Cursor
from .journals import INTERBRANCH
from .rules import HEAD_OFFICE, IDR, add_months, money, show, to_unit
from .state import ACTIVE, CLOSED, DORMANT, INACTIVE, NO_CREDIT, NO_DEBIT, Till

FAILED, SILENT = "999", "888"
# The field of the request that becomes the narrative (SPEC section 3). The rails keep the name of the other side, see send and suspend.
NARRATIVE = {"DEP": "narrative", "WDL": "narrative", "TRF": "narrative", "GLJ": "narrative", "REV": "reason", "CLS": "reason", "TDB": "reason",
             "PAY": "batchName", "ATM": "terminalId", "BIL": "billReference", "VAP": "vaNo", "QRP": "merchantId", "EXO": "beneficiaryName",
             "EXS": None, "EXI": "senderName", "SUS": "senderName", "SUR": None}
METHODS = {"TIL": "open_till", "TIC": "close_till", "DEP": "deposit", "WDL": "withdraw", "ATM": "atm", "TRF": "transfer",
           "VAP": "virtual_account", "BIL": "bill", "PAY": "payroll", "QRP": "qris", "EXO": "send", "EXS": "settle", "EXI": "receive",
           "SUS": "suspend", "SUR": "resolve_suspense", "REV": "reverse", "TDO": "place", "TDB": "break_deposit", "LND": "disburse",
           "LNR": "repay", "LNO": "pay_off", "FXD": "exchange", "GLJ": "manual", "CLS": "close"}


class Request:
    """The command behind a journal. lines are the business lines the contract asks for."""

    def __init__(self, operation, amount, lines, debited=None, currency=IDR, fee=0, is_covered=True, is_seed=False, is_unusual=False):
        self.operation, self.amount, self.lines, self.debited, self.currency, self.fee = operation, amount, lines, debited, currency, fee
        self.is_covered, self.is_seed, self.is_unusual = is_covered, is_seed, is_unusual


def line(account, side, amount):
    return account.branch, account.gl, account.number, account.currency, side, amount


def head(side, gl, amount, currency=IDR):
    return HEAD_OFFICE, gl, "", currency, side, amount


class Business:
    def __init__(self, state, rules, findings, data, people):
        self.state, self.rules, self.findings, self.people = state, rules, findings, people
        self.orders = Cursor(data.records("payment_order"))
        self.tills = {row["till_id"]: row for row in data.records("till")}
        self.suspense = {int(row["journal_no"]): row for row in data.records("suspense_item")}
        self.suspense_ends = {int(row["resolution_journal_no"]): row for row in self.suspense.values() if row["resolution_journal_no"]}
        self.merchants = {row["merchantId"] for row in rules.seed["merchants"]}
        self.pending, self.settlements, self.exceptions = {}, {}, []
        self.seed_tills = {(row["userId"], money(row["opening"])) for row in rules.seed["tills"]}
        self.begin_day()

    def begin_day(self):
        self.usage, self.reversible, self.reversed, self.till_differences = {}, {}, set(), {}

    def add(self, check, text):
        self.findings.add(check, text)

    def check(self, journal, approval):
        """Returns the request, or None when the journal cannot be read as its transaction code."""
        method = METHODS.get(journal.code)
        if method is None:
            self.add("POSTING_RULES", f"{journal}: the code does not belong into the day")
            return None
        try:
            request = getattr(self, method)(journal, journal.business, approval)
        except (IndexError, KeyError, ValueError, AttributeError, TypeError) as problem:
            self.add("POSTING_RULES", f"{journal}: cannot be read ({type(problem).__name__} {problem})")
            return None
        if request.lines != journal.business:
            different = next((pair for pair in zip(journal.business, request.lines) if pair[0] != pair[1]), None)
            self.add("POSTING_RULES", f"{journal}: expected {len(request.lines)} lines, first difference {different}")
        if request.operation:
            self.people.check(journal, approval, request)
        self._check_narrative(journal, approval)
        if self.rules.codes[journal.code]["reversible"]:
            self.reversible[journal.number] = journal
        return request

    # ---- helpers ------------------------------------------------------------------------------

    def _check_narrative(self, journal, approval):
        if journal.code not in NARRATIVE:
            self.findings.compare("NARRATIVES", str(journal), journal.narrative, "")
        elif not journal.narrative:
            self.add("NARRATIVES", f"{journal}: no narrative")
        elif approval and (field := NARRATIVE[journal.code]) in (payload := json.loads(approval["payload"])):
            self.findings.compare("NARRATIVES", str(journal), journal.narrative, payload[field])

    def account(self, entry):
        return self.state.accounts[entry[2]]

    def debit(self, journal, account, amount):
        """The common checks of a debited account."""
        if not account.is_transactional or account.status != ACTIVE or account.restriction in NO_DEBIT or not self._exists(account):
            self.add("ACCOUNT_USE", f"{journal}: {account.number} may not be debited ({account.status}, {account.restriction})")
        if account.available < amount:
            self.add("ACCOUNT_USE", f"{journal}: {account.number} has {show(account.available)} available for {show(amount)}")

    def credit_failure(self, account):
        """The error symbol of the common checks of a credited account, or None."""
        if account.status == CLOSED:
            return "ACCOUNT_CLOSED"
        if account.restriction in NO_CREDIT:
            return "ACCOUNT_RESTRICTED"
        return "ACCOUNT_DORMANT" if account.status == DORMANT else None

    def credit(self, journal, account):
        failure = self.credit_failure(account)
        if failure or not account.is_transactional or not self._exists(account):
            self.add("ACCOUNT_USE", f"{journal}: {account.number} may not be credited ({failure})")

    def _exists(self, account):
        return account.joined and account.opened <= self.state.today

    def fee_lines(self, account, fee):
        return [line(account, "D", fee), (account.branch, "4010", "", IDR, "C", fee)] if fee else []

    def fee(self, code, currency=IDR):
        return self.rules.fees.get((code, currency), 0)

    def limits(self, journal, operation, account, amount):
        rule = self.rules.channel_limit(journal.channel, operation, account.currency)
        if rule is None:
            if journal.channel in ("WEB", "MOBILE", "ATM"):
                self.add("LIMITS", f"{journal}: {journal.channel} has no limit for {account.currency}")
        elif amount > rule[0] or self.usage.get((account.number, journal.channel), 0) + amount > rule[1]:
            self.add("LIMITS", f"{journal}: {show(amount)} is above a limit of {journal.channel}")

    def till(self, journal):
        till = self.state.tills.get(journal.till)
        if till is None or till.user != journal.maker:
            self.add("TILLS", f"{journal}: no open till {journal.till} of {journal.maker}")
            raise ValueError("till")
        return till

    # ---- tills --------------------------------------------------------------------------------

    def open_till(self, journal, lines, _):
        branch, amount = self.rules.users[journal.maker]["branch"], lines[0][5]
        if any(till.user == journal.maker for till in self.state.tills.values()):
            self.add("TILLS", f"{journal}: {journal.maker} has an open till already")
        row = self.tills[journal.till]
        found = row["user_id"], row["branch_code"], row["business_date"], row["currency"], row["opening_amount"], row["opened_at"]
        wanted = journal.maker, branch, journal.day, IDR, show(amount), journal.posted_at
        self.findings.compare("TILLS", f"{journal.till}", found, wanted)
        self.state.tills[journal.till] = Till(journal.till, journal.maker, branch, amount)
        is_seed = journal.day == self.state.last_day and (journal.maker, amount) in self.seed_tills
        return Request("TILL_OPEN", amount, [(branch, "1020", "", IDR, "D", amount), (branch, "1010", "", IDR, "C", amount)],
                       is_seed=is_seed)

    def close_till(self, journal, lines, _):
        till = self.till(journal)
        counted = lines[0][5] if lines[0][1] == "1010" else 0
        difference, row = counted - till.cash, self.tills[till.id]
        found = row["cash_in"], row["cash_out"], row["counted_amount"], row["status"], row["closed_at"], row["closed_by"]
        wanted = show(till.cash_in), show(till.cash_out), show(counted), "CLOSED", journal.posted_at, journal.maker
        self.findings.compare("TILLS", till.id, found, wanted)
        del self.state.tills[till.id]
        total = self.till_differences[till.user] = self.till_differences.get(till.user, 0) + abs(difference)
        if difference:
            self.exceptions.append({"type": "CASH_DIFFERENCE", "business_date": journal.day, "branch_code": till.branch,
                                    "amount": show(abs(difference)), "currency": IDR, "source_ref": f"NX{journal.number}", "opened_at": journal.posted_at})
        expected = [(till.branch, "1010", "", IDR, "D", counted), (till.branch, "5030", "", IDR, "D", max(-difference, 0)),
                    (till.branch, "1020", "", IDR, "C", till.cash), (till.branch, "4040", "", IDR, "C", max(difference, 0))]
        is_unusual = difference != 0 and total > self.rules.till_authority.get(self.rules.role(journal.maker), 0)
        return Request("TILL_CLOSE", abs(difference), [entry for entry in expected if entry[5]], is_unusual=is_unusual)

    def deposit(self, journal, lines, _):
        till, account, amount = self.till(journal), self.account(lines[1]), lines[0][5]
        self.credit(journal, account)
        till.cash_in += amount
        return Request("CASH_DEPOSIT", amount, [(till.branch, "1020", "", IDR, "D", amount), line(account, "C", amount)])

    def withdraw(self, journal, lines, _):
        till, account, amount = self.till(journal), self.account(lines[0]), lines[0][5]
        self.debit(journal, account, amount)
        if till.cash < amount:
            self.add("TILLS", f"{journal}: {till.id} holds {show(till.cash)}")
        till.cash_out += amount
        return Request("CASH_WITHDRAWAL", amount, [line(account, "D", amount), (till.branch, "1020", "", IDR, "C", amount)], account)

    # ---- transfers and payments ---------------------------------------------------------------

    def _payment(self, journal, operation, account, amount, fee, others):
        self.debit(journal, account, amount + fee)
        self.limits(journal, operation, account, amount)
        return Request(operation, amount, [line(account, "D", amount), *others, *self.fee_lines(account, fee)], account, account.currency, fee)

    def atm(self, journal, lines, _):
        amount = lines[0][5]
        return self._payment(journal, "ATM_WITHDRAWAL", self.account(lines[0]), amount, self.fee("ATM_WITHDRAWAL"), [head("C", "1030", amount)])

    def transfer(self, journal, lines, _, operation="TRANSFER_INTERNAL"):
        source, target, amount = self.account(lines[0]), self.account(lines[1]), lines[0][5]
        self.credit(journal, target)
        if source is target or source.currency != target.currency:
            self.add("ACCOUNT_USE", f"{journal}: {source.number} and {target.number} do not fit together")
        return self._payment(journal, operation, source, amount, self.fee(operation, source.currency), [line(target, "C", amount)])

    def virtual_account(self, journal, lines, approval):
        number = journal.narrative
        if self.state.virtual_accounts.get(number) != (lines[1][2], ACTIVE):
            self.add("ACCOUNT_USE", f"{journal}: virtual account {number} does not lead to {lines[1][2]}")
        return self.transfer(journal, lines, approval, "VA_PAYMENT")

    def bill(self, journal, lines, _):
        amount = lines[0][5]
        return self._payment(journal, "BILL_PAYMENT", self.account(lines[0]), amount, self.fee("BILL_PAYMENT"), [head("C", "2400", amount)])

    def qris(self, journal, lines, _):
        amount, rail = lines[0][5], self.rules.rails["QRIS"]
        if journal.narrative not in self.merchants or not rail["low"] <= amount <= rail["high"]:
            self.add("LIMITS", f"{journal}: unknown merchant or amount outside the range of QRIS")
        return self._payment(journal, "QRIS_PAYMENT", self.account(lines[0]), amount, rail["cost"], [head("C", rail["settlementGl"], amount)])

    def payroll(self, journal, lines, _):
        source, paid = self.account(lines[0]), []
        for entry in lines[1:]:
            if entry[4] != "C" or not entry[2]:
                break
            target = self.account(entry)
            self.credit(journal, target)
            paid.append(line(target, "C", entry[5]))
        total = sum(entry[5] for entry in paid)
        if not 1 <= len(paid) <= 500 or source.number in {entry[2] for entry in paid}:
            self.add("POSTING_RULES", f"{journal}: {len(paid)} payroll lines")
        return self._payment(journal, "PAYROLL_BATCH", source, total, self.fee("PAYROLL_LINE") * len(paid), paid)

    # ---- payment rails ------------------------------------------------------------------------

    def send(self, journal, lines, _):
        account, amount, row = self.account(lines[0]), lines[0][5], self.orders.take()
        if row is None or int(row["journal_no"]) != journal.number:
            self.add("RAILS", f"{journal}: the next payment order is {row and row['order_id']}")
            raise ValueError("payment order")
        rail = self.rules.rails[row["rail"]]
        found = row["account_no"], row["amount"], row["fee"], row["business_date"], row["maker"], row["created_at"]
        wanted = account.number, show(amount), show(rail["cost"]), journal.day, journal.maker, journal.posted_at
        self.findings.compare("RAILS", row["order_id"], found, wanted)
        self.findings.compare("NARRATIVES", str(journal), journal.narrative, row["beneficiary_name"])
        if not rail["low"] <= amount <= rail["high"]:
            self.add("LIMITS", f"{journal}: outside the range of {row['rail']}")
        self.pending[journal.number] = journal, row
        if row["settlement_journal_no"]:
            self.settlements[int(row["settlement_journal_no"])] = journal.number
        if row["to_account_no"].endswith(SILENT):
            self.exceptions.append({"type": "RAIL_TIMEOUT", "business_date": journal.day, "branch_code": HEAD_OFFICE, "amount": show(amount),
                                    "currency": IDR, "source_ref": row["order_id"], "resolved_at": row["resolved_at"], "resolution_note": ""})
        self.state.open_orders[journal.number] = amount
        return self._payment(journal, "EXTERNAL_TRANSFER", account, amount, rail["cost"], [head("C", "2310", amount)])

    def _finish_order(self, journal, approval, outcome):
        """The adapter answers at once with the context of the order, a doubtful order needs ORDER_RESOLVE by somebody else."""
        original, row = self.pending.pop(self.settlements.pop(journal.number))
        del self.state.open_orders[original.number]
        suffix, name = row["to_account_no"][-3:], f"{row['order_id']} with {journal}"
        self.findings.compare("RAILS", name, (row["status"], row["resolved_at"]), (outcome, journal.posted_at))
        self.findings.compare("NARRATIVES", str(journal), journal.narrative, original.narrative)
        if suffix != SILENT:
            if (suffix == FAILED) != (outcome == "REJECTED") or journal.day != original.day:
                self.add("RAILS", f"{name}: unexpected answer of the adapter")
            context = [(j.maker, j.checker, j.channel, j.origin, j.approval) for j in (journal, original)]
            self.findings.compare("RAILS", name, *context)
            return original, row, None
        if original.maker == journal.maker or approval and approval["barred_checker"] != original.maker:
            self.add("MAKER_CHECKER", f"{name}: the maker of the order may not resolve it")
        return original, row, "ORDER_RESOLVE"

    def settle(self, journal, _, approval):
        original, row, operation = self._finish_order(journal, approval, "SETTLED")
        amount = original.lines[0][5]
        lines = [head("D", "2310", amount), head("C", self.rules.rails[row["rail"]]["settlementGl"], amount)]
        return Request(operation, 0, lines, is_covered=False)

    def _rail_of(self, gl):
        return next(name for name, rail in self.rules.rails.items() if rail["settlementGl"] == gl and name != "QRIS")

    def receive(self, journal, lines, _):
        account, amount = self.account(lines[1]), lines[0][5]
        self._rail_of(lines[0][1])
        self.credit(journal, account)
        if account.currency != IDR:
            self.add("ACCOUNT_USE", f"{journal}: {account.number} is not a rupiah account")
        return Request("INCOMING_CREDIT", amount, [head("D", lines[0][1], amount), line(account, "C", amount)])

    def suspend(self, journal, lines, _):
        row, amount = self.suspense[journal.number], lines[0][5]
        account = self.state.accounts.get(row["to_account_no"])
        if account is None:
            reason = "ACCOUNT_NOT_FOUND"
        elif not account.is_transactional:
            reason = "PRODUCT_NOT_ELIGIBLE"
        else:
            reason = "CURRENCY_MISMATCH" if account.currency != IDR else self.credit_failure(account)
        found = row["reason"], row["amount"], row["currency"], row["business_date"], row["created_at"], row["rail"]
        wanted = reason, show(amount), IDR, journal.day, journal.posted_at, self._rail_of(lines[0][1])
        self.findings.compare("SUSPENSE", row["suspense_id"], found, wanted)
        self.findings.compare("NARRATIVES", str(journal), journal.narrative, row["sender_name"])
        self.state.open_suspense[row["suspense_id"]] = amount
        return Request("INCOMING_CREDIT", amount, [head("D", lines[0][1], amount), head("C", "2300", amount)])

    def resolve_suspense(self, journal, lines, _):
        row = self.suspense_ends[journal.number]
        amount = self.state.open_suspense.pop(row["suspense_id"])
        self.findings.compare("SUSPENSE", row["suspense_id"], (row["status"], row["resolved_at"]), ("RESOLVED", journal.posted_at))
        self.findings.compare("NARRATIVES", str(journal), journal.narrative, row["sender_name"])
        if lines[1][2]:
            account = self.account(lines[1])
            self.credit(journal, account)
            credit = line(account, "C", amount)
        else:
            credit = head("C", self.rules.rails[row["rail"]]["settlementGl"], amount)
        return Request("SUSPENSE_RESOLVE", amount, [head("D", "2300", amount), credit], is_covered=bool(lines[1][2]))

    # ---- reversal -----------------------------------------------------------------------------

    def reverse(self, journal, lines, approval):
        number = journal.reversal_of
        if number in self.pending:
            original, _, operation = self._finish_order(journal, approval, "REJECTED")
            request = Request(operation, 0, None, is_covered=False)
        else:
            original = self.reversible[number]
            request = self._requested_reversal(journal, original)
        if number in self.reversed:
            self.add("REVERSALS", f"{journal}: NX{number} is reversed twice")
        self.reversed.add(number)
        mirrored = [(*entry[:4], "C" if entry[4] == "D" else "D", entry[5]) for entry in original.lines]
        if mirrored != journal.lines:
            self.add("REVERSALS", f"{journal}: the lines do not mirror {original}")
        if any(self.state.accounts[entry[2]].status == CLOSED for entry in original.lines if entry[2]):
            self.add("REVERSALS", f"{journal}: an account of {original} is closed")
        request.lines = [entry for entry in mirrored if entry[1] != INTERBRANCH]
        return request

    def _requested_reversal(self, journal, original):
        for entry in original.lines:
            if entry[2] and entry[4] == "C" and self.account(entry).available < entry[5]:
                self.add("REVERSALS", f"{journal}: {entry[2]} cannot give back {show(entry[5])}")
        if original.code in ("DEP", "WDL"):
            till, amount = self.state.tills.get(original.till), original.lines[0][5]
            if till is None or journal.till != original.till:
                self.add("REVERSALS", f"{journal}: the till of {original} is not open")
            elif original.code == "DEP":
                till.cash_out += amount
            else:
                till.cash_in += amount
        if self.rules.is_branch_scoped(journal.maker) and self.rules.users[journal.maker]["branch"] != original.origin:
            self.add("REVERSALS", f"{journal}: {original} has another origin branch")
        currency = next(entry[3] for entry in original.lines if entry[4] == "D")
        total = sum(entry[5] for entry in original.lines if entry[4] == "D" and entry[1] != INTERBRANCH and entry[3] == currency)
        return Request("REVERSAL", total, None, currency=currency, is_covered=original.code != "GLJ")

    # ---- deposits, loans, foreign exchange, services ------------------------------------------

    def place(self, journal, lines, _):
        source, account, amount = self.account(lines[0]), self.account(lines[1]), lines[0][5]
        deposit, today = self.state.deposits[account.number], date.fromordinal(self.state.today)
        self.debit(journal, source, amount)
        if deposit.start or deposit.linked is not source or account.opened != self.state.today or account.cif != source.cif or \
                account.branch != source.branch or amount < money(self.rules.products[account.product]["minPlacement"]):
            self.add("TERM_DEPOSITS", f"{journal}: the placement does not fit {account.number}")
        deposit.principal, deposit.start, deposit.maturity = amount, today, add_months(today, deposit.months)
        return Request("TD_OPEN", amount, [line(source, "D", amount), line(account, "C", amount)], source)

    def break_deposit(self, journal, _, __):
        account = self.account(next(entry for entry in journal.business if entry[2]))
        deposit = self.state.deposits[account.number]
        if deposit.status != "ACTIVE" or not deposit.start:
            self.add("TERM_DEPOSITS", f"{journal}: {account.number} is not active")
        accrued = [(account.branch, "2100", "", IDR, "D", account.posted), (account.branch, "5020", "", IDR, "C", account.posted)]
        lines = (accrued if account.posted else []) + [line(account, "D", deposit.principal), line(deposit.linked, "C", deposit.principal)]
        deposit.status = "BROKEN"
        self.end(account)
        return Request("TD_BREAK", 0, lines, account, is_covered=False)

    def end(self, account):
        account.status, account.closed, account.accrued, account.posted = CLOSED, self.state.today, 0, 0

    def disburse(self, journal, lines, _):
        account, target, amount = self.account(lines[0]), self.account(lines[1]), lines[0][5]
        loan, product = self.state.loans[account.number], self.rules.products[account.product]
        self.credit(journal, target)
        if loan.started or loan.settlement is not target or loan.principal != amount or account.cif != target.cif or \
                loan.start.toordinal() != self.state.today or target.restriction in NO_DEBIT or account.branch != target.branch or \
                not money(product["minPrincipal"]) <= amount <= money(product["maxPrincipal"]) or \
                not product["minTermMonths"] <= loan.months <= product["maxTermMonths"]:
            self.add("LOANS", f"{journal}: the disbursement does not fit {account.number}")
        loan.started = True
        fee = to_unit(amount * int(product["provisionFeeRate"].replace(".", "")), 100 * 10 ** 6, self.rules.units[IDR])
        return Request("LOAN_ORIGINATE", amount, [line(account, "D", amount), line(target, "C", amount), *self.fee_lines(target, fee)],
                       target, fee=fee)

    def late_fee(self, loan, position):
        """Penalty of a due instalment today."""
        principal, interest = loan.plan[position]
        days = self.state.today - loan.recognised[position]
        return to_unit((principal + interest) * loan.penalty_rate * days, 36500 * 10 ** 6, self.rules.units[IDR])

    def instalment_lines(self, loan, source, number):
        """Lines that pay the oldest due instalment. Marks it as paid with the journal number."""
        position = loan.due[0]
        principal, interest = loan.plan[position]
        late, branch = self.late_fee(loan, position), loan.account.branch
        del loan.due[0]
        loan.paid[position] = self.state.today, number, late
        self.finish_loan(loan)
        lines = [line(source, "D", principal + interest + late), (branch, "1210", "", IDR, "C", interest), line(loan.account, "C", principal),
                 (branch, "4030", "", IDR, "C", late)]
        return [entry for entry in lines if entry[5]]

    def finish_loan(self, loan):
        if not loan.due and loan.next == len(loan.plan):
            loan.is_paid_off = True
            self.end(loan.account)

    def repay(self, journal, lines, _):
        source = self.account(lines[0])
        loan = self.state.loans[next(entry[2] for entry in lines if entry[4] == "C" and entry[2])]
        expected = self.instalment_lines(loan, source, journal.number)
        self.debit(journal, source, expected[0][5])
        return Request("LOAN_REPAY", expected[0][5], expected, source)

    def pay_off(self, journal, lines, _):
        source, loan, branch = self.account(lines[0]), self.state.loans[lines[1][2]], lines[1][0]
        interest = sum(loan.plan[position][1] for position in loan.due)
        late = {position: self.late_fee(loan, position) for position in loan.due}
        since = add_months(loan.start, loan.next) if loan.next else loan.start
        days = max(self.state.today - since.toordinal(), 0)
        accrued = to_unit(loan.scheduled_principal * loan.rate * days, 36500 * 10 ** 6, self.rules.units[IDR])
        principal, penalty = loan.account.ledger, sum(late.values())
        total = principal + interest + accrued + penalty
        self.debit(journal, source, total)
        for position, amount in late.items():
            loan.paid[position] = self.state.today, journal.number, amount
        loan.due.clear()
        loan.is_paid_off = True
        self.end(loan.account)
        expected = [line(source, "D", total), line(loan.account, "C", principal), (branch, "1210", "", IDR, "C", interest),
                    (branch, "4020", "", IDR, "C", accrued), (branch, "4030", "", IDR, "C", penalty)]
        return Request("LOAN_PAYOFF", total, [entry for entry in expected if entry[5]], source)

    def exchange(self, journal, lines, _):
        source, target = self.account(lines[0]), self.account(lines[-1])
        selling = target.currency == IDR
        foreign, currency = (lines[0][5], source.currency) if selling else (lines[-1][5], target.currency)
        buy, sell = self.state.rates[currency, journal.day]
        rupiah = to_unit(foreign * (buy if selling else sell), 10 ** 6, self.rules.units[IDR])
        if (source.currency == IDR) == selling or (currency, journal.day) not in self.people.rate_requests:
            self.add("FX", f"{journal}: no usable rate or not exactly one rupiah account")
        self.credit(journal, target)
        if selling:
            expected = [line(source, "D", foreign), head("C", "1300", foreign, currency), head("D", "1310", rupiah), line(target, "C", rupiah)]
        else:
            expected = [line(source, "D", rupiah), head("C", "1310", rupiah), head("D", "1300", foreign, currency), line(target, "C", foreign)]
        self.debit(journal, source, expected[0][5])
        if expected != lines:
            self.add("FX", f"{journal}: the amounts do not follow from the rate of the day")
        return Request("FX_DEAL", rupiah, expected, source)

    def manual(self, journal, lines, _):
        wrong = sorted({entry[1] for entry in lines} - self.rules.manual)
        if wrong or len(lines) > 500:
            self.add("POSTING_RULES", f"{journal}: GL {wrong} is not open to manual journals")
        return Request("GL_JOURNAL", 0, lines, is_covered=False)

    def close(self, journal, lines, _):
        account, target = self.account(next(entry for entry in lines if entry[2])), self.account(lines[-1])
        gross, branch, currency = account.posted, account.branch, account.currency
        tax = self.rules.tax(gross, currency, account.ledger)
        total = account.ledger + gross - tax
        self.credit(journal, target)
        if account.status not in (ACTIVE, INACTIVE, DORMANT) or account.restriction in NO_DEBIT or account.held:
            self.add("ACCOUNT_USE", f"{journal}: {account.number} may not be closed")
        expected = [(branch, "2100", "", currency, "D", gross), line(account, "C", gross), line(account, "D", tax),
                    (branch, "2200", "", currency, "C", tax), line(account, "D", total), line(target, "C", total)]
        self.end(account)
        return Request("ACCOUNT_CLOSE", total, [entry for entry in expected if entry[5]], account, currency)

