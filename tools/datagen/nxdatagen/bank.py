"""State of the bank and the only place that posts journals.

Accounts are positions in account number order. Their state lives in arrays, so memory grows with the accounts and not with the journals.
A journal line is a tuple (branch, gl, account, currency, side, amount) with branch and currency as catalogue positions, account -1 for
a line without an account, side 0 for debit and 1 for credit, and the amount in hundredths.
"""
import json
from array import array
from collections import defaultdict
from datetime import date

from .contract import HEAD_OFFICE, LOAN, SAVINGS, GIRO
from .money import cents, millionths, money

DEBIT, CREDIT = 0, 1
NO_ACCOUNT = -1
INTERBRANCH = "1900"
ACTIVE, INACTIVE, DORMANT, CLOSED = range(4)
STATUS = ["ACTIVE", "INACTIVE", "DORMANT", "CLOSED"]
RESTRICTIONS = ["NONE", "DEBIT", "CREDIT", "ALL"]
NEVER = 0
CASH_CODES = ("DEP", "WDL")


class Defect(Exception):
    """The generator tried to write data that break the specification."""


class Till:
    __slots__ = ("id", "user", "branch", "opening", "cash_in", "cash_out", "opened_at", "difference")

    def __init__(self, identifier, user, branch, opening, opened_at):
        self.id, self.user, self.branch, self.opening, self.opened_at = identifier, user, branch, opening, opened_at
        self.cash_in = self.cash_out = 0
        self.difference = None

    @property
    def cash(self):
        return self.opening + self.cash_in - self.cash_out


class Bank:
    def __init__(self, contract, population, output):
        self.contract, self.output = contract, output
        accounts = population.accounts
        self.number = [account.number for account in accounts]
        self.branch = array("b", (account.branch for account in accounts))
        self.product = array("b", (account.product for account in accounts))
        self.kind = array("b", (contract.products[account.product].kind for account in accounts))
        self.gl = [contract.products[account.product].gl for account in accounts]
        self.currency = array("b", (account.currency for account in accounts))
        self.opened = array("l", (account.opened for account in accounts))
        self.closed = array("l", (account.closed or NEVER for account in accounts))
        self.last = array("l", (account.last for account in accounts))
        self.reactivated = array("l", [NEVER]) * len(accounts)
        self.status = array("b", (STATUS.index(account.status) for account in accounts))
        self.restriction = array("b", (RESTRICTIONS.index(account.restriction) for account in accounts))
        self.ledger = array("q", [0]) * len(accounts)
        self.accrued = array("q", [0]) * len(accounts)
        self.posted = array("q", [0]) * len(accounts)
        self.held = array("q", [0]) * len(accounts)
        self.reserved = array("q", [0]) * len(accounts)
        position = {id(customer): index for index, customer in enumerate(population.customers)}
        self.owner = array("l", (position[id(account.customer)] for account in accounts))
        self.high_risk = [customer.risk == "HIGH" for customer in population.customers]
        self.cif = [customer.cif for customer in population.customers]
        self.open = bytearray(account.minute == 0 and not account.seeded for account in accounts)

        self.cells = {}
        self.journal_no = self.transactions = 0
        self.by_code, self.by_channel = defaultdict(int), defaultdict(int)
        self.counters, self.approvals = defaultdict(int), defaultdict(int)
        self.risk_flags, self.exceptions = [], []
        self._limits()
        self.journal_file, self.line_file = output["journal"], output["journal_line"]

    def _limits(self):
        parameter = self.contract.parameter
        self.large_cash, self.high_risk_amount = cents(parameter("risk.largeCash.idr")), cents(parameter("risk.highRiskCif.idr"))
        self.reactivated_amount, self.velocity = cents(parameter("risk.reactivated.idr")), int(parameter("risk.velocity.count"))
        self.tax_rate = millionths(parameter("tax.interest.ratePercent"))
        self.tax_free_up_to = cents(parameter("tax.interest.exemptUpTo"))
        self._approvers = {}

    # ---- the day ------------------------------------------------------------------------------

    def begin_day(self, day):
        self.today, self.day_text = day.toordinal(), day.isoformat()
        self.usage, self.debit_journals, self.cash_today = {}, {}, {}

    def stamp(self, second):
        return f"{self.day_text} {second // 3600:02d}:{second // 60 % 60:02d}:{second % 60:02d}"

    def next_id(self, prefix):
        self.counters[prefix] += 1
        return f"{prefix}{self.counters[prefix]}"

    # ---- lines --------------------------------------------------------------------------------

    def account_line(self, side, account, amount):
        return self.branch[account], self.gl[account], account, self.currency[account], side, amount

    def available(self, account):
        """Balance the generator may spend: without holds and without money set aside for an instalment or a payroll."""
        return self.ledger[account] - self.held[account] - self.reserved[account]

    def is_usable(self, account):
        """Active, unrestricted and already opened, so it can be debited and credited."""
        return self.open[account] and self.status[account] == ACTIVE and not self.restriction[account]

    def gl_balance(self, branch, gl, currency):
        cell = self.cells.get((branch, gl, currency))
        return cell[DEBIT] - cell[CREDIT] if cell else 0

    # ---- posting ------------------------------------------------------------------------------

    def post(self, code, second, context, lines, narrative="", fee=0, reversal_of="", till=""):
        """Completes the lines with GL 1900, writes the journal and moves every balance. Returns the journal number.

        narrative is the text of the request that SPEC section 3 names for the code, and empty for every other code.
        """
        origin, channel, maker, checker, approval = context
        net, first_currency, total = {}, lines[0][3], 0
        for branch, gl, _, currency, side, amount in lines:
            key = branch, currency
            if side == DEBIT:
                net[key] = net.get(key, 0) + amount
                if currency == first_currency and gl != INTERBRANCH:
                    total += amount
            else:
                net[key] = net.get(key, 0) - amount
        if len(net) > 1:
            self._add_interbranch_lines(net, lines)
        elif net[key]:
            raise Defect(f"{code} on {self.day_text} is not balanced")
        self.journal_no = number = self.journal_no + 1
        self.last_lines = lines
        self._write_lines(number, lines)
        codes, currencies, day = self.contract.branch_codes, self.contract.currency_codes, self.day_text
        self.journal_file.line(
            f"{number},{code},{day},{day},{codes[origin]},{channel},{maker},{checker},{narrative},{approval},{reversal_of},{till},"
            f"{money(total)},{currencies[first_currency]},{len(lines)},{self.stamp(second)}\n")
        self.by_code[code] += 1
        self.by_channel[channel] += 1
        if code in self.contract.customer_initiated:
            self.transactions += 1
            self._customer_activity(number, code, channel, second, lines, fee)
        return number

    @staticmethod
    def _add_interbranch_lines(net, lines):
        by_currency = defaultdict(int)
        for (branch, currency), value in net.items():
            by_currency[currency] += value
        if any(by_currency.values()):
            raise Defect("Debits and credits differ before the inter-branch lines")
        for branch, currency in sorted(net):
            value = net[branch, currency]
            if value:
                lines.append((branch, INTERBRANCH, NO_ACCOUNT, currency, CREDIT if value > 0 else DEBIT, abs(value)))

    def _write_lines(self, number, lines):
        codes, currencies, cells, ledger = self.contract.branch_codes, self.contract.currency_codes, self.cells, self.ledger
        rows, head = [], f"{number},"
        for position, (branch, gl, account, currency, side, amount) in enumerate(lines, 1):
            if amount <= 0:
                raise Defect(f"Line {position} of journal {number} has no amount")
            cell = cells.get((branch, gl, currency))
            if cell is None:
                cell = cells[branch, gl, currency] = [0, 0]
            cell[side] += amount
            text = (f"{head}{position},{self.day_text},{codes[branch]},{gl},{self.number[account] if account >= 0 else ''},"
                    f"{currencies[currency]},{'C' if side else 'D'},{amount // 100}.{amount % 100:02d},")
            if account >= 0:
                balance = ledger[account] + (amount if (side == CREDIT) != (self.kind[account] == LOAN) else -amount)
                if balance < 0:
                    raise Defect(f"Journal {number} overdraws {self.number[account]}")
                ledger[account] = balance
                rows.append(f"{text}{balance // 100}.{balance % 100:02d}\n")
            else:
                rows.append(text + "\n")
        self.line_file.lines(rows)

    # ---- what a customer transaction leaves behind --------------------------------------------

    def _customer_activity(self, number, code, channel, second, lines, fee):
        debits = {}
        for _, _, account, _, side, amount in lines:
            if account >= 0:
                self.last[account] = self.today
                if side == DEBIT:
                    debits[account] = debits.get(account, 0) + amount
        for account, amount in debits.items():
            if amount > fee:
                key = account, channel
                self.usage[key] = self.usage.get(key, 0) + amount - fee
        self._raise_risk_flags(number, code, second, lines, debits)

    def _raise_risk_flags(self, number, code, second, lines, debits):
        found, idr = {}, self.contract.idr
        if code in CASH_CODES:
            account, amount = next((line[2], line[5]) for line in lines if line[2] >= 0)
            key = self.owner[account], code
            total, largest = self.cash_today.get(key, (0, 0))
            total, largest = self.cash_today[key] = total + amount, max(largest, amount)
            if amount >= self.large_cash:
                found["R01_LARGE_CASH"] = account, amount, "Large cash in one journal"
            elif total >= self.large_cash > largest:
                found["R02_STRUCTURING"] = account, total, "Cash of one day in journals below the threshold"
        for account, amount in debits.items():
            if self.kind[account] not in (SAVINGS, GIRO):
                continue
            count = self.debit_journals[account] = self.debit_journals.get(account, 0) + 1
            if count >= self.velocity:
                found.setdefault("R03_VELOCITY", (account, amount, f"Customer debit number {self.velocity} or later on one date"))
            if self.currency[account] == idr:
                if amount >= self.reactivated_amount and self.reactivated[account] == self.today:
                    found.setdefault("R04_REACTIVATED", (account, amount, "Large debit on the day of the reactivation"))
                if amount >= self.high_risk_amount and self.high_risk[self.owner[account]]:
                    found.setdefault("R05_HIGH_RISK_CIF", (account, amount, "Large debit of a customer rated HIGH"))
        for rule in sorted(found):
            account, amount, detail = found[rule]
            self.risk_flags.append((self.next_id("RF"), rule, number, self.number[account], self.cif[self.owner[account]], money(amount),
                                    self.day_text, detail, self.stamp(second)))

    # ---- maker and checker --------------------------------------------------------------------

    def checker_for(self, operation, maker, origin, amount, currency, barred=""):
        """The first user who may approve the request, or None when nobody has the authority."""
        key = operation, maker, origin, currency
        if key not in self._approvers:
            self._approvers[key] = list(self._candidates(operation, maker, origin, currency))
        return next((user for user, authority in self._approvers[key] if authority >= amount and user != barred), None)

    def _candidates(self, operation, maker, origin, currency):
        contract, home = self.contract, self.contract.branch_codes[origin]
        for role in contract.approver_roles[operation]:
            for user in contract.staff(role):
                if user != maker and (contract.scope[role] == "BANK" or contract.users[user]["branch"] == home):
                    yield user, contract.authority.get((role, currency), 0)

    def needs_approval(self, operation, maker, amount, currency):
        policy = self.contract.policy[operation]
        if policy == "OVER_AUTHORITY":
            return amount > self.contract.authority.get((self.contract.users[maker]["role"], currency), 0)
        return policy == "ALWAYS"

    def approved(self, operation, second, origin, channel, maker, amount, currency, payload, summary, *, covered=True, barred="",
                 till="", posts=True, reason=""):
        """Stores an approved request and returns the context of its journal. Returns None when nobody may approve the amount.

        covered is false for requests without an amount the checker must have authority for.
        """
        checker = self.checker_for(operation, maker, origin, amount if covered else 0, currency, barred)
        if checker is None:
            return None
        identifier = self.approval(operation, second, origin, channel, maker, amount if covered else None, currency, payload, summary,
                                   checker=checker, status="APPROVED", barred=barred, till=till, reason=reason,
                                   reference=f"NX{self.journal_no + 1}" if posts else None)
        return origin, channel, maker, checker, identifier

    def approval(self, operation, second, origin, channel, maker, amount, currency, payload, summary, *, checker=None, status="PENDING",
                 barred="", till="", reason="", decided_at=None, decision_reason=None, reference=None):
        identifier, contract = self.next_id("AP"), self.contract
        decided = None if status == "PENDING" else self.stamp(second if decided_at is None else decided_at)
        self.output["approval"].row(
            identifier, operation, channel, contract.branch_codes[origin], maker, checker, status, reason or contract.policy[operation],
            ",".join(contract.approver_roles[operation]), barred or None, None if amount is None else money(amount),
            None if amount is None else contract.currency_codes[currency], json.dumps(payload, separators=(",", ":")), summary,
            f"datagen-{identifier}", f"datagen-{identifier}", till or None, self.day_text, self.stamp(second - 240), decided,
            decision_reason, reference)
        self.approvals[status] += 1
        return identifier

    # ---- exceptions ---------------------------------------------------------------------------

    def open_exception(self, kind, second, branch, amount, source, detail):
        item = [self.next_id("EX"), kind, self.day_text, self.contract.branch_codes[branch], money(amount), "IDR", source, detail, "OPEN",
                self.stamp(second), None, None, None]
        self.exceptions.append(item)
        return item

    def resolve_exception(self, item, second, user, note=None):
        item[8], item[10], item[11], item[12] = "RESOLVED", user, self.stamp(second), note

    # ---- totals -------------------------------------------------------------------------------

    def interest_tax(self, gross, currency, base):
        """round(gross * rate / 100). Rupiah interest is exempt when the base is small enough."""
        if currency == self.contract.idr and base <= self.tax_free_up_to:
            return 0
        unit = self.contract.units[currency]
        return (2 * gross * self.tax_rate + 100_000_000 * unit) // (200_000_000 * unit) * unit


def iso(ordinal):
    return date.fromordinal(ordinal).isoformat() if ordinal else None


__all__ = ["ACTIVE", "CLOSED", "CREDIT", "DEBIT", "DORMANT", "HEAD_OFFICE", "INACTIVE", "INTERBRANCH", "NO_ACCOUNT", "RESTRICTIONS",
           "STATUS", "Bank", "Defect", "Till", "iso"]
