"""State of the bank while the journals are replayed."""
from datetime import date

from .rules import IDR, instalment_plan, money, six

ACTIVE, INACTIVE, DORMANT, CLOSED = "ACTIVE", "INACTIVE", "DORMANT", "CLOSED"
NO_DEBIT, NO_CREDIT = ("DEBIT", "ALL"), ("CREDIT", "ALL")


def day_number(text):
    return date.fromisoformat(text).toordinal() if text else None


class Account:
    """Starts as the account stood before the history. final holds the fields of account.csv to compare with at the end."""

    __slots__ = ("number", "cif", "branch", "product", "kind", "gl", "currency", "unit", "tiers", "fee", "ledger", "accrued", "posted", "held",
                 "opened", "closed", "last", "status", "restriction", "reactivated", "seeded", "joined", "final")

    def __init__(self, row, rules):
        (self.number, self.cif, self.branch, self.product, self.gl, self.currency, status, restriction, ledger, accrued, posted, opened,
         closed, last, reactivated) = row
        product = rules.products[self.product]
        self.kind, self.unit, self.tiers = product["kind"], rules.units[self.currency], rules.tiers(self.product)
        self.fee = money(product.get("monthlyFee", "0.00"))
        self.ledger = self.accrued = self.posted = self.held = 0
        self.opened, self.closed, self.last, self.reactivated = day_number(opened), None, None, None
        self.status, self.restriction, self.seeded, self.joined = ACTIVE, restriction, False, True
        self.final = (status, restriction, money(ledger), six(accrued), money(posted), day_number(closed), day_number(last),
                      day_number(reactivated))

    @property
    def is_transactional(self):
        return self.kind in ("SAVINGS", "GIRO")

    @property
    def available(self):
        return self.ledger - self.held

    def state(self):
        return self.status, self.restriction, self.ledger, self.accrued, self.posted, self.closed, self.last, self.reactivated


class Deposit:
    """A term deposit at the start of its first cycle. Later cycles follow from the maturity rule."""

    __slots__ = ("account", "linked", "principal", "rate", "months", "start", "maturity", "instruction", "status", "rollovers", "final")

    def __init__(self, row, accounts):
        number, linked, principal, rate, months, start, maturity, self.instruction, status, rollovers = row
        self.account, self.linked = accounts[number], accounts[linked]
        self.rate, self.months, self.principal, self.status, self.rollovers = six(rate), int(months), 0, "ACTIVE", 0
        self.start = self.maturity = None
        self.final = money(principal), date.fromisoformat(start), date.fromisoformat(maturity), status, int(rollovers)

    def state(self):
        return self.principal, self.start, self.maturity, self.status, self.rollovers


class Loan:
    """A loan with the plan computed from its terms. next is the position of the first instalment that is still scheduled."""

    __slots__ = ("account", "settlement", "principal", "rate", "penalty_rate", "months", "start", "payment", "plan", "next", "due",
                 "recognised", "paid", "started", "is_paid_off")

    def __init__(self, row, accounts):
        number, settlement, principal, rate, penalty_rate, months, start, payment, _ = row
        self.account, self.settlement, self.principal = accounts[number], accounts[settlement], money(principal)
        self.rate, self.penalty_rate, self.months, self.start = six(rate), six(penalty_rate), int(months), date.fromisoformat(start)
        self.payment, self.plan = instalment_plan(self.principal, self.rate, self.months)
        self.next, self.due, self.recognised, self.paid = 0, [], {}, {}
        self.started = self.is_paid_off = False

    @property
    def scheduled_principal(self):
        return sum(principal for principal, _ in self.plan[self.next:])


class Till:
    __slots__ = ("id", "user", "branch", "opening", "cash_in", "cash_out")

    def __init__(self, identifier, user, branch, opening):
        self.id, self.user, self.branch, self.opening, self.cash_in, self.cash_out = identifier, user, branch, opening, 0, 0

    @property
    def cash(self):
        return self.opening + self.cash_in - self.cash_out


class State:
    def __init__(self, data, rules):
        self.rules = rules
        self.accounts = {row[0]: Account(row, rules) for row in data.rows("account")}
        for row in rules.seed["accounts"]:
            account = self.accounts.get(row["accountNo"])
            if account:
                account.seeded, account.joined = True, False
        self.ordered = list(self.accounts.values())
        self.deposits = {row[0]: Deposit(row, self.accounts) for row in data.rows("term_deposit")}
        self.loans = {row[0]: Loan(row, self.accounts) for row in data.rows("loan")}
        self.high_risk = set()
        self.virtual_accounts = {}
        self.tills, self.open_orders, self.open_suspense = {}, {}, {}
        self.cells = {}  # (branch, gl, currency) -> [debits, credits]
        self.rates = {(row["currency"], row["rate_date"]): (six(row["buy_rate"]), six(row["sell_rate"])) for row in data.records("fx_rate")}
        self.by_code, self.by_channel, self.approvals = {}, {}, {}
        self.journals = self.last_journal = 0

    def balance(self, branch, gl, currency=IDR):
        """Debit minus credit."""
        debits, credits = self.cells.get((branch, gl, currency), (0, 0))
        return debits - credits
