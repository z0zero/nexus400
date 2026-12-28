"""One method per operation of SPEC section 5. Each posts the journals of the operation and leaves the state the contract asks for.

The callers choose amounts and accounts that pass the checks of the contract. A method that returns None posted nothing.
"""
from collections import deque

from .bank import ACTIVE, CLOSED, CREDIT, DEBIT, HEAD_OFFICE, NO_ACCOUNT, Till
from .money import MILLION, money, percentage, round_to_unit
from .names import BANKS, outside_name

SELF_SERVICE = frozenset(("MOBILE", "WEB", "ATM", "RAIL"))
CHANNEL_USER = "SVCCHNL"
RTGS_FROM = 100_000_001_00


class Order:
    __slots__ = ("id", "rail", "source", "bank", "to_account", "beneficiary", "amount", "fee", "status", "journal", "settlement", "day",
                 "maker", "created", "resolved", "lines", "exception")

    def row(self, number):
        return (f"{self.id},{self.rail},{number},{self.bank},{self.to_account},{self.beneficiary},{money(self.amount)},{money(self.fee)},"
                f"{self.status},{self.journal},{self.settlement or ''},{self.day},{self.maker},{self.created},{self.resolved or ''},\n")


class SuspenseItem:
    __slots__ = ("id", "rail", "to_account", "amount", "reason", "sender_bank", "sender", "journal", "resolution", "day", "created",
                 "resolved")


class Services:
    def __init__(self, bank, batches, names):
        self.bank, self.batches, self.contract, self.names = bank, batches, bank.contract, names
        self.idr = bank.contract.idr
        self.orders, self.suspense, self.holds = deque(), [], []
        self.till_of, self.rates = {}, {}
        self.now = 0

    # ---- context ------------------------------------------------------------------------------

    def _context(self, operation, channel, maker, origin, amount, currency, payload, summary, **options):
        """Origin, channel, maker, checker and approval of a journal. payload is a function, because few requests need one."""
        if channel in SELF_SERVICE:
            return origin, channel, CHANNEL_USER, "", ""
        if not self.bank.needs_approval(operation, maker, amount, currency):
            return origin, channel, maker, "", ""
        return self.bank.approved(operation, self.now, origin, channel, maker, amount, currency, payload(), summary, **options)

    def _origin(self, maker, source):
        """The branch of a branch-scoped maker, otherwise the branch of the account to debit."""
        user = self.contract.users.get(maker, {"role": "CHANNEL"})
        if self.contract.scope[user["role"]] == "BRANCH":
            return self.contract.branch_index[user["branch"]]
        return self.bank.branch[source] if source is not None else HEAD_OFFICE

    def _fee_lines(self, account, fee):
        if not fee:
            return []
        return [self.bank.account_line(DEBIT, account, fee), (self.bank.branch[account], "4010", NO_ACCOUNT, self.idr, CREDIT, fee)]

    def _central(self, side, gl, amount, currency=None):
        return HEAD_OFFICE, gl, NO_ACCOUNT, self.idr if currency is None else currency, side, amount

    # ---- tills --------------------------------------------------------------------------------

    def open_till(self, user, amount, with_approval=True):
        bank, branch = self.bank, self._origin(user, None)
        summary = f"Open till with {money(amount)} IDR"
        context = (branch, "TELLER", user, "", "")
        if with_approval:
            context = self._context("TILL_OPEN", "TELLER", user, branch, amount, self.idr, lambda: {"amount": money(amount)}, summary)
        till = Till(bank.next_id("TL"), user, branch, amount, bank.stamp(self.now))
        self.till_of[user] = self.batches.tills[till.id] = till
        return bank.post("TIL", self.now, context, [(branch, "1020", NO_ACCOUNT, self.idr, DEBIT, amount),
                                                    (branch, "1010", NO_ACCOUNT, self.idr, CREDIT, amount)], "Till open", till=till.id)

    def close_till(self, till, difference=0):
        bank, branch, expected, user = self.bank, till.branch, till.cash, till.user
        counted, context = expected + difference, (till.branch, "TELLER", user, "", "")
        allowed = self.contract.till_difference_authority.get(self.contract.users[user]["role"], 0)
        if abs(difference) > allowed:
            context = bank.approved("TILL_CLOSE", self.now, branch, "TELLER", user, abs(difference), self.idr,
                                    {"countedAmount": money(counted)}, f"Close till with a difference of {money(abs(difference))} IDR",
                                    till=till.id, reason="TILL_DIFFERENCE")
        lines = [(branch, "1010", NO_ACCOUNT, self.idr, DEBIT, counted), (branch, "5030", NO_ACCOUNT, self.idr, DEBIT, max(-difference, 0)),
                 (branch, "1020", NO_ACCOUNT, self.idr, CREDIT, expected), (branch, "4040", NO_ACCOUNT, self.idr, CREDIT, max(difference, 0))]
        bank.post("TIC", self.now, context, [line for line in lines if line[5]], "Till close", till=till.id)
        del self.till_of[user], self.batches.tills[till.id]
        self.write_till(till, counted)
        if difference:
            kind = "shortage" if difference < 0 else "overage"
            return bank.open_exception("CASH_DIFFERENCE", self.now, self.contract.branch_codes[branch], abs(difference), till.id,
                                       f"Cash {kind} at the closing of {user}")
        return None

    def write_till(self, till, counted=None):
        bank, is_closed = self.bank, counted is not None
        bank.output["till"].row(till.id, till.user, self.contract.branch_codes[till.branch], bank.day_text, "IDR", money(till.opening),
                                money(till.cash_in), money(till.cash_out), money(counted) if is_closed else None,
                                "CLOSED" if is_closed else "OPEN", till.opened_at, bank.stamp(self.now) if is_closed else None,
                                till.user if is_closed else None)

    # ---- cash ---------------------------------------------------------------------------------

    def deposit(self, till, account, amount):
        context = self._context("CASH_DEPOSIT", "TELLER", till.user, till.branch, amount, self.idr, lambda: self._cash_payload(account, amount),
                                f"Cash deposit of {money(amount)} IDR", till=till.id)
        if context is None:
            return None
        till.cash_in += amount
        return self.bank.post("DEP", self.now, context, [(till.branch, "1020", NO_ACCOUNT, self.idr, DEBIT, amount),
                                                         self.bank.account_line(CREDIT, account, amount)], "Cash deposit", till=till.id)

    def withdraw(self, till, account, amount):
        if till.cash < amount:
            return None
        context = self._context("CASH_WITHDRAWAL", "TELLER", till.user, till.branch, amount, self.idr,
                                lambda: self._cash_payload(account, amount), f"Cash withdrawal of {money(amount)} IDR", till=till.id)
        if context is None:
            return None
        till.cash_out += amount
        return self.bank.post("WDL", self.now, context, [self.bank.account_line(DEBIT, account, amount),
                                                         (till.branch, "1020", NO_ACCOUNT, self.idr, CREDIT, amount)],
                              "Cash withdrawal", till=till.id)

    def _cash_payload(self, account, amount):
        return {"accountNo": self.bank.number[account], "amount": money(amount)}

    def atm(self, account, amount):
        fee = self.contract.fees["ATM_WITHDRAWAL"]
        lines = [self.bank.account_line(DEBIT, account, amount), self._central(CREDIT, "1030", amount)] + self._fee_lines(account, fee)
        return self.bank.post("ATM", self.now, (self.bank.branch[account], "ATM", CHANNEL_USER, "", ""), lines, "ATM withdrawal", fee)

    # ---- transfers and payments ---------------------------------------------------------------

    def transfer(self, source, target, amount, channel, maker=CHANNEL_USER):
        bank, currency = self.bank, self.bank.currency[source]
        context = self._context("TRANSFER_INTERNAL", channel, maker, self._origin(maker, source), amount, currency,
                                lambda: {"fromAccountNo": bank.number[source], "toAccountNo": bank.number[target], "amount": money(amount)},
                                f"Transfer of {money(amount)} {self.contract.currency_codes[currency]}")
        if context is None:
            return None
        return bank.post("TRF", self.now, context, [bank.account_line(DEBIT, source, amount), bank.account_line(CREDIT, target, amount)],
                         "Internal transfer")

    def pay_virtual_account(self, source, va_no, target, amount, channel, maker=CHANNEL_USER):
        bank = self.bank
        context = self._context("VA_PAYMENT", channel, maker, self._origin(maker, source), amount, self.idr,
                                lambda: {"vaNo": va_no, "fromAccountNo": bank.number[source], "amount": money(amount)},
                                f"Virtual account payment of {money(amount)} IDR")
        if context is None:
            return None
        return bank.post("VAP", self.now, context, [bank.account_line(DEBIT, source, amount), bank.account_line(CREDIT, target, amount)],
                         f"Virtual account payment {va_no}")

    def pay_bill(self, source, biller, reference, amount, channel, maker=CHANNEL_USER):
        bank, fee = self.bank, self.contract.fees["BILL_PAYMENT"]
        context = self._context("BILL_PAYMENT", channel, maker, self._origin(maker, source), amount, self.idr,
                                lambda: {"billerCode": biller, "billReference": reference, "fromAccountNo": bank.number[source],
                                         "amount": money(amount)}, f"Bill payment of {money(amount)} IDR")
        if context is None:
            return None
        lines = [bank.account_line(DEBIT, source, amount), self._central(CREDIT, "2400", amount)] + self._fee_lines(source, fee)
        return bank.post("BIL", self.now, context, lines, f"Bill payment {biller} {reference}", fee)

    def pay_merchant(self, source, merchant, amount, channel):
        lines = [self.bank.account_line(DEBIT, source, amount), self._central(CREDIT, "1140", amount)]
        return self.bank.post("QRP", self.now, (self.bank.branch[source], channel, CHANNEL_USER, "", ""), lines, f"QRIS payment {merchant}")

    def pay_salaries(self, source, salaries, maker, name):
        bank, number, fee = self.bank, self.bank.number, self.contract.fees["PAYROLL_LINE"] * len(salaries)
        total = sum(amount for _, amount in salaries)
        context = self._context("PAYROLL_BATCH", "TELLER", maker, self._origin(maker, source), total, self.idr,
                                lambda: {"fromAccountNo": number[source], "batchName": name,
                                         "lines": [{"accountNo": number[account], "amount": money(amount)} for account, amount in salaries]},
                                f"Payroll {name} with {len(salaries)} lines")
        lines = [bank.account_line(DEBIT, source, total)] + [bank.account_line(CREDIT, account, amount) for account, amount in salaries]
        return bank.post("PAY", self.now, context, lines + self._fee_lines(source, fee), f"Payroll {name}", fee)

    # ---- payment rails ------------------------------------------------------------------------

    def send(self, source, rail, amount, to_account, channel, maker=CHANNEL_USER):
        """EXTERNAL_TRANSFER with the answer of the synthetic adapter, which looks at the last three digits of the destination."""
        bank, order, fee = self.bank, Order(), self.contract.rails[rail]["fee"]
        order.bank, order.beneficiary = self.names.pick(BANKS), outside_name(self.names)
        context = self._context("EXTERNAL_TRANSFER", channel, maker, self._origin(maker, source), amount, self.idr,
                                lambda: {"rail": rail, "fromAccountNo": bank.number[source], "toBank": order.bank, "toAccountNo": to_account,
                                         "beneficiaryName": order.beneficiary, "amount": money(amount)},
                                f"{rail} transfer of {money(amount)} IDR")
        if context is None:
            return None
        lines = [bank.account_line(DEBIT, source, amount), self._central(CREDIT, "2310", amount)] + self._fee_lines(source, fee)
        order.journal = bank.post("EXO", self.now, context, lines, f"{rail} transfer", fee)
        order.id, order.rail, order.source, order.to_account = bank.next_id("PO"), rail, source, to_account
        order.amount, order.fee, order.day, order.maker, order.created = amount, fee, bank.day_text, context[2], bank.stamp(self.now)
        order.settlement = order.resolved = order.exception = None
        order.status, order.lines = "SENT", lines
        self.orders.append(order)
        self.now += 1 + order.journal % 3
        if to_account.endswith("888"):
            order.status = "IN_DOUBT"
            self.batches.open_orders[order.id] = order
            order.exception = bank.open_exception("RAIL_TIMEOUT", self.now, self.contract.branch_codes[bank.branch[source]], amount, order.id,
                                                  f"No answer from {rail}")
        else:
            self._settle(order, "REJECTED" if to_account.endswith("999") else "SETTLED", context)
        return order

    def _settle(self, order, outcome, context):
        bank = self.bank
        if outcome == "SETTLED":
            lines = [self._central(DEBIT, "2310", order.amount), self._central(CREDIT, self.contract.rails[order.rail]["gl"], order.amount)]
            order.settlement = bank.post("EXS", self.now, context, lines, f"{order.rail} settlement {order.id}")
        else:
            order.settlement = bank.post("REV", self.now, context, swapped(order.lines), f"{order.rail} transfer rejected",
                                         reversal_of=order.journal)
        order.status, order.resolved, order.lines = outcome, bank.stamp(self.now), None
        while self.orders and self.orders[0].settlement:
            done = self.orders.popleft()
            bank.output["payment_order"].line(done.row(bank.number[done.source]))

    def resolve_order(self, order, outcome, maker):
        context = self.bank.approved("ORDER_RESOLVE", self.now, HEAD_OFFICE, "TELLER", maker, 0, self.idr,
                                     {"orderId": order.id, "outcome": outcome}, f"Resolve {order.id} as {outcome}", covered=False,
                                     barred=order.maker)
        del self.batches.open_orders[order.id]
        self._settle(order, outcome, context)
        self.bank.resolve_exception(order.exception, self.now, maker, f"Order {outcome.lower()} after enquiry")

    def receive(self, account, amount):
        """INCOMING_CREDIT to an account that may be credited."""
        rail = self._rail_for(amount)
        lines = [self._central(DEBIT, self.contract.rails[rail]["gl"], amount), self.bank.account_line(CREDIT, account, amount)]
        return self.bank.post("EXI", self.now, (HEAD_OFFICE, "RAIL", CHANNEL_USER, "", ""), lines, f"{rail} credit")

    @staticmethod
    def _rail_for(amount):
        return "RTGS" if amount >= RTGS_FROM else "SKNBI" if amount % 700_000 == 0 else "BIFAST"

    def receive_unknown(self, to_account, amount, reason):
        """INCOMING_CREDIT that cannot be applied and waits in suspense."""
        bank, item = self.bank, SuspenseItem()
        item.rail, item.to_account, item.amount, item.reason = self._rail_for(amount), to_account, amount, reason
        item.sender_bank, item.sender = self.names.pick(BANKS), outside_name(self.names)
        lines = [self._central(DEBIT, self.contract.rails[item.rail]["gl"], amount), self._central(CREDIT, "2300", amount)]
        item.journal = bank.post("SUS", self.now, (HEAD_OFFICE, "RAIL", CHANNEL_USER, "", ""), lines, f"{item.rail} credit to suspense")
        item.id, item.day, item.created = bank.next_id("SU"), bank.day_text, bank.stamp(self.now)
        item.resolution = item.resolved = None
        self.batches.open_suspense[item.id] = item
        self.suspense.append(item)
        return item

    def resolve_suspense(self, item, account, maker):
        """Credits the account, or returns the money when account is None."""
        bank, payload = self.bank, {"suspenseId": item.id, "action": "RETURN"}
        if account is not None:
            payload = {"suspenseId": item.id, "action": "CREDIT_ACCOUNT", "accountNo": bank.number[account]}
        context = bank.approved("SUSPENSE_RESOLVE", self.now, HEAD_OFFICE, "TELLER", maker, item.amount, self.idr, payload,
                                f"Resolve {item.id} over {money(item.amount)} IDR", covered=account is not None)
        credit = self._central(CREDIT, self.contract.rails[item.rail]["gl"], item.amount) if account is None else \
            bank.account_line(CREDIT, account, item.amount)
        item.resolution = bank.post("SUR", self.now, context, [self._central(DEBIT, "2300", item.amount), credit], f"Suspense {item.id}")
        item.resolved = bank.stamp(self.now)
        del self.batches.open_suspense[item.id]

    # ---- reversal -----------------------------------------------------------------------------

    def reverse(self, journal, code, lines, till, maker, reason):
        """REVERSAL on the same business date. Returns None when an account or the till lacks the money."""
        bank, debits = self.bank, {}
        for _, _, account, _, side, amount in lines:
            if account >= 0:
                debits[account] = debits.get(account, 0) + (amount if side == CREDIT else -amount)
        if any(bank.status[account] == CLOSED or bank.available(account) < amount for account, amount in debits.items()):
            return None
        cash = lines[0][5] if code in ("DEP", "WDL") else 0
        if cash and (till.id not in self.batches.tills or code == "DEP" and till.cash < cash):
            return None
        total = sum(line[5] for line in lines if line[4] == DEBIT and line[1] != "1900")
        origin = self._origin(maker, None)
        context = bank.approved("REVERSAL", self.now, origin, "TELLER", maker, total, lines[0][3],
                                {"reference": f"NX{journal}", "reason": reason}, f"Reverse NX{journal} over {money(total)}",
                                till=till.id if cash else "")
        if context is None:
            return None
        if code == "DEP":
            till.cash_out += cash
        elif code == "WDL":
            till.cash_in += cash
        return bank.post("REV", self.now, context, swapped(lines), f"Reversal of NX{journal}", reversal_of=journal, till=till.id if cash else "")

    # ---- foreign exchange ---------------------------------------------------------------------

    def exchange(self, source, target, foreign, maker):
        """FX_DEAL between a rupiah account and a foreign currency account of the same customer."""
        bank, selling = self.bank, self.bank.currency[target] == self.idr
        currency = bank.currency[source] if selling else bank.currency[target]
        buy, _, sell = self.rates[currency]
        rupiah = round_to_unit(foreign * (buy if selling else sell), MILLION, self.contract.units[self.idr])
        if bank.available(source) < (foreign if selling else rupiah):
            return None
        context = self._context("FX_DEAL", "TELLER", maker, self._origin(maker, source), rupiah, self.idr,
                                lambda: {"fromAccountNo": bank.number[source], "toAccountNo": bank.number[target],
                                         "foreignAmount": money(foreign)},
                                f"FX deal of {money(foreign)} {self.contract.currency_codes[currency]}")
        if context is None:
            return None
        if selling:
            lines = [bank.account_line(DEBIT, source, foreign), self._central(CREDIT, "1300", foreign, currency),
                     self._central(DEBIT, "1310", rupiah), bank.account_line(CREDIT, target, rupiah)]
        else:
            lines = [bank.account_line(DEBIT, source, rupiah), self._central(CREDIT, "1310", rupiah),
                     self._central(DEBIT, "1300", foreign, currency), bank.account_line(CREDIT, target, foreign)]
        return bank.post("FXD", self.now, context, lines, "FX deal")

    def rupiah_for(self, foreign, currency):
        """What a customer pays for foreign currency today."""
        return round_to_unit(foreign * self.rates[currency][2], MILLION, self.contract.units[self.idr])

    # ---- term deposits ------------------------------------------------------------------------

    def place_deposit(self, deposit, maker):
        bank, source, account, amount = self.bank, deposit.linked.index, deposit.account.index, deposit.principal
        context = self._context("TD_OPEN", "TELLER", maker, self._origin(maker, source), amount, self.idr,
                                lambda: {"fromAccountNo": bank.number[source], "productCode": deposit.product.code, "amount": money(amount),
                                         "instruction": deposit.instruction}, f"Term deposit {deposit.product.code} of {money(amount)} IDR")
        bank.open[account] = True
        self.batches.expect_maturity(deposit)
        return bank.post("TDO", self.now, context, [bank.account_line(DEBIT, source, amount), bank.account_line(CREDIT, account, amount)],
                         "Term deposit placement")

    def break_deposit(self, deposit, maker):
        bank, account, linked = self.bank, deposit.account.index, deposit.linked.index
        branch, accrued = bank.branch[account], bank.posted[account]
        context = bank.approved("TD_BREAK", self.now, self._origin(maker, account), "TELLER", maker, 0, self.idr,
                                {"accountNo": bank.number[account], "reason": "Customer request"}, f"Break term deposit {bank.number[account]}",
                                covered=False)
        lines = [(branch, "2100", NO_ACCOUNT, self.idr, DEBIT, accrued), (branch, "5020", NO_ACCOUNT, self.idr, CREDIT, accrued)] \
            if accrued else []
        lines += [bank.account_line(DEBIT, account, deposit.principal), bank.account_line(CREDIT, linked, deposit.principal)]
        journal = bank.post("TDB", self.now, context, lines, "Term deposit broken")
        bank.accrued[account] = bank.posted[account] = 0
        deposit.status = "BROKEN"
        self.batches.close_account(account)
        return journal

    # ---- loans --------------------------------------------------------------------------------

    def disburse(self, book, maker):
        bank, loan, settlement = self.bank, book.loan, book.settlement
        unit = self.contract.units[self.idr]
        fee = percentage(loan.principal, self.batches.product.provision_rate, unit)
        payload = {"cifNo": loan.account.customer.cif, "productCode": self.batches.product.code, "principal": money(loan.principal),
                   "termMonths": loan.months, "settlementAccountNo": bank.number[settlement]}
        context = bank.approved("LOAN_ORIGINATE", self.now, self._origin(maker, settlement), "TELLER", maker, loan.principal, self.idr, payload,
                                f"Loan of {money(loan.principal)} IDR over {loan.months} months")
        bank.open[book.account] = True
        self.batches.expect_instalment(book)
        lines = [bank.account_line(DEBIT, book.account, loan.principal), bank.account_line(CREDIT, settlement, loan.principal)]
        return bank.post("LND", self.now, context, lines + self._fee_lines(settlement, fee), "Loan disbursement", fee)

    def repay(self, book, maker):
        bank, source = self.bank, book.settlement
        total, _ = self.batches.instalment_total(book, book.due[0])
        context = self._context("LOAN_REPAY", "TELLER", maker, self._origin(maker, source), total, self.idr,
                                lambda: self._loan_payload(book), f"Repay {bank.number[book.account]} with {money(total)} IDR")
        return self.batches.collect(book, source, context, self.now, "Loan repayment")

    def _loan_payload(self, book):
        return {"loanAccountNo": self.bank.number[book.account], "fromAccountNo": self.bank.number[book.settlement]}

    def payoff_amounts(self, book):
        """Principal, interest due, accrued interest and penalty of a payoff today (SPEC section 7)."""
        unit = self.contract.units[self.idr]
        interest = sum(book.rows[position][1] for position in book.due)
        late = sum(self.batches.instalment_total(book, position)[1] for position in book.due)
        since = book.due_date(book.next - 1) if book.next else book.start
        days = max(self.bank.today - since.toordinal(), 0)
        accrued = round_to_unit(book.scheduled_principal * self.batches.product.rate * days, 36500 * MILLION, unit)
        return self.bank.ledger[book.account], interest, accrued, late

    def pay_off(self, book, maker):
        bank, source, branch = self.bank, book.settlement, self.bank.branch[book.account]
        principal, interest, accrued, late = self.payoff_amounts(book)
        total = principal + interest + accrued + late
        penalties = [(position, self.batches.instalment_total(book, position)[1]) for position in book.due]
        context = self._context("LOAN_PAYOFF", "TELLER", maker, self._origin(maker, source), total, self.idr,
                                lambda: self._loan_payload(book), f"Pay off {bank.number[book.account]} with {money(total)} IDR")
        lines = [bank.account_line(DEBIT, source, total), bank.account_line(CREDIT, book.account, principal)]
        lines += [(branch, gl, NO_ACCOUNT, self.idr, CREDIT, amount) for gl, amount in (("1210", interest), ("4020", accrued), ("4030", late))
                  if amount]
        journal = bank.post("LNO", self.now, context, lines, "Loan payoff")
        for position, amount in penalties:
            book.paid[position] = bank.today, journal, amount
        book.due.clear()
        self.batches.overdue.pop(book.account, None)
        self.batches.finish_loan(book)
        return journal

    # ---- account services ---------------------------------------------------------------------

    def open_account(self, account):
        self.bank.open[account] = True
        self.batches.watch(account)

    def reactivate(self, account, maker):
        bank = self.bank
        self._service("ACCOUNT_REACTIVATE", account, maker, {"reason": "Customer visit"}, "Reactivate")
        bank.status[account], bank.last[account], bank.reactivated[account] = ACTIVE, bank.today, bank.today
        self.batches.watch(account)

    def restrict(self, account, maker):
        self._service("ACCOUNT_RESTRICT", account, maker, {"restriction": "DEBIT", "reason": "Customer request"}, "Restrict debits of")
        self.bank.restriction[account] = 1

    def _service(self, operation, account, maker, payload, verb):
        number = self.bank.number[account]
        self.bank.approved(operation, self.now, self.bank.branch[account], "TELLER", maker, 0, self.idr, {"accountNo": number, **payload},
                           f"{verb} {number}", covered=False, posts=False)

    def close(self, account, payout, maker):
        """ACCOUNT_CLOSE. Pays the accrued interest and moves the balance to another account."""
        bank, branch, currency = self.bank, self.bank.branch[account], self.bank.currency[account]
        gross = bank.posted[account]
        tax = bank.interest_tax(gross, currency, bank.ledger[account])
        total = bank.ledger[account] + gross - tax
        context = bank.approved("ACCOUNT_CLOSE", self.now, branch, "TELLER", maker, total, currency,
                                {"accountNo": bank.number[account], "payoutAccountNo": bank.number[payout], "reason": "Customer request"},
                                f"Close {bank.number[account]}")
        lines = []
        if gross:
            lines = [(branch, "2100", NO_ACCOUNT, currency, DEBIT, gross), bank.account_line(CREDIT, account, gross)]
        if tax:
            lines += [bank.account_line(DEBIT, account, tax), (branch, "2200", NO_ACCOUNT, currency, CREDIT, tax)]
        lines += [bank.account_line(DEBIT, account, total), bank.account_line(CREDIT, payout, total)]
        journal = bank.post("CLS", self.now, context, lines, "Account closed")
        bank.accrued[account] = bank.posted[account] = 0
        self.batches.close_account(account)
        return journal

    def place_hold(self, account, amount, maker):
        hold = [self.bank.next_id("HD"), account, amount, "Pending dispute", "ACTIVE", maker, self.bank.stamp(self.now), None, None]
        self.holds.append(hold)
        self.bank.held[account] += amount
        return hold

    def release_hold(self, hold, maker):
        account = hold[1]
        self.bank.approved("HOLD_RELEASE", self.now, self.bank.branch[account], "TELLER", maker, 0, self.idr, {"holdId": hold[0]},
                           f"Release {hold[0]}", covered=False, posts=False)
        self.bank.held[account] -= hold[2]
        hold[4], hold[7], hold[8] = "RELEASED", maker, self.bank.stamp(self.now)

    # ---- head office --------------------------------------------------------------------------

    def set_rate(self, currency, rates, maker):
        names = dict(zip(("buy", "mid", "sell"), (f"{rate // MILLION}.{rate % MILLION:06d}" for rate in rates)))
        code = self.contract.currency_codes[currency]
        self.bank.approved("FX_RATE_SET", self.now, HEAD_OFFICE, "TELLER", maker, 0, currency,
                           {"currency": code, "rateDate": self.bank.day_text, **names}, f"FX rates {code} for {self.bank.day_text}",
                           covered=False, posts=False)
        self.rates[currency] = rates

    def manual_journal(self, lines, narrative, maker):
        """GL_JOURNAL. lines are (branch, gl, side, amount) in rupiah."""
        codes = self.contract.branch_codes
        payload = {"narrative": narrative, "lines": [{"branch": codes[branch], "gl": gl, "currency": "IDR", "drCr": "DC"[side],
                                                      "amount": money(amount)} for branch, gl, side, amount in lines]}
        context = self.bank.approved("GL_JOURNAL", self.now, HEAD_OFFICE, "TELLER", maker, 0, self.idr, payload, narrative, covered=False)
        return self.bank.post("GLJ", self.now, context, [(branch, gl, NO_ACCOUNT, self.idr, side, amount) for branch, gl, side, amount in lines],
                              narrative)

    # ---- requests that never post -------------------------------------------------------------

    def refused_transfer(self, source, target, amount, maker, outcome):
        """A transfer above the authority of its maker that is rejected, expires at the end of the day or still waits."""
        bank = self.bank
        payload = {"fromAccountNo": bank.number[source], "toAccountNo": bank.number[target], "amount": money(amount)}
        origin = self._origin(maker, source)
        details = {"status": outcome}
        if outcome == "REJECTED":
            details.update(checker=bank.checker_for("TRANSFER_INTERNAL", maker, origin, 0, self.idr), decision_reason="Customer not reached")
        elif outcome == "EXPIRED":
            details["decided_at"] = 22 * 3600 + 25
            self.batches.expiring += 1
        bank.approval("TRANSFER_INTERNAL", self.now, origin, "TELLER", maker, amount, self.idr, payload, f"Transfer of {money(amount)} IDR",
                      **details)


def swapped(lines):
    return [(branch, gl, account, currency, 1 - side, amount) for branch, gl, account, currency, side, amount in lines]
