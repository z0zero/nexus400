"""Compares the tables of the open business date with the replayed state, and the reference data with the contract."""
import re
from datetime import date

from .rules import add_months, money, show, six
from .state import CLOSED, INACTIVE

NAME = re.compile(r"(Contoh )?[A-Z][a-z]+ [A-Z][a-z]+ SYN[0-9]+")
CATALOGUES = {"branch": ("branches", "branches", ("code", "name", "city", "kind")),
              "currency": ("currencies", "currencies", ("code", "name", "postingScale")),
              "gl_account": ("gl-accounts", "accounts", ("code", "name", "class", "centralised", "manual")),
              "txn_code": ("txn-codes", "txnCodes", ("code", "name", "customerInitiated", "reversible")),
              "product": ("products", "products", ("code", "name", "class", "kind", "controlGl", "minBalance")),
              "parameter": ("parameters", "parameters", ("key", "value", "type", "min", "max", "description"))}
SEEDED = {"app_user": ("users", ("userId", "name", "role", "branch")), "biller": ("billers", ("billerCode", "name")),
          "merchant": ("merchants", ("merchantId", "name", "city"))}
SEEDED_PRODUCTS = {"term_deposit": ("termDeposits", ("accountNo", "linkedAccountNo", "principal", "rate", "termMonths", "startDate",
                                                     "maturityDate", "instruction", "status")),
                   "loan": ("loans", ("accountNo", "settlementAccountNo", "principal", "rate", "penaltyRate", "termMonths", "startDate",
                                      "payment", "status")),
                   "virtual_account": ("virtualAccounts", ("vaNo", "name", "accountNo", "status"))}


def as_text(value):
    if value is None:
        return ""
    return str(value).lower() if isinstance(value, bool) else str(value)


def check_reference_data(data, rules, findings):
    for table, (document, key, fields) in CATALOGUES.items():
        defaults = {"minBalance": "0.00"}
        wanted = [[as_text(row.get(field, defaults.get(field))) for field in fields] for row in rules.catalogue[document][key]]
        findings.compare("REFERENCE_DATA", table, list(data.rows(table)), wanted)
    for table, (key, fields) in SEEDED.items():
        findings.compare("REFERENCE_DATA", table, list(data.rows(table)), [[as_text(row.get(field)) for field in fields] for row in rules.seed[key]])
    rates = {tuple(row[:2]): row[2:] for row in data.rows("fx_rate")}
    for row in rules.seed["fxRates"]:
        findings.compare("REFERENCE_DATA", f"FX rate {row['currency']} {row['rateDate']}", rates.get((row["currency"], row["rateDate"])),
                         [row["buy"], row["mid"], row["sell"]])
    for key, (buy, middle, sell) in rates.items():
        if not 0 < six(buy) <= six(middle) <= six(sell):
            findings.add("REFERENCE_DATA", f"FX rate {key}: buy, mid and sell are out of order")


class MasterData:
    """Customers, virtual accounts and number series."""

    def __init__(self, data, state, rules, findings):
        self.data, self.state, self.rules, self.findings = data, state, rules, findings
        self.highest = {}

    def add(self, text):
        self.findings.add("MASTER_DATA", text)

    def check(self, opening):
        customers = self._check_customers()
        for account in self.state.ordered:
            self._check_account(account, customers)
        for number, _, target, status in self.data.rows("virtual_account"):
            account = self.state.accounts.get(target)
            self._used(f"VA-{number[2:5]}", number[5:])
            if account is None or not number.startswith("88") or number[2:5] != account.branch or not account.is_transactional or \
                    account.currency != "IDR" or status == "ACTIVE" and account.final[0] == CLOSED:
                self.add(f"Virtual account {number} does not fit {target}")
            self.state.virtual_accounts[number] = target, status
        found = {series: int(last) for series, last in self.data.rows("number_series")}
        self.findings.compare("MASTER_DATA", "Number series", found, self.highest)
        self._check_seed(customers)
        return len(customers)

    def _used(self, series, number):
        self.highest[series] = max(self.highest.get(series, 0), int(number))

    def _check_customers(self):
        customers, seeded = {}, {row["cifNo"] for row in self.rules.seed["customers"]}
        for cif, branch, name, kind, risk, status, email, phone, opened in self.data.rows("customer"):
            self._used(f"CIF-{branch}", cif[3:])
            if len(cif) != 10 or cif[:3] != branch or (email, phone) != (f"cif{cif}@example.invalid", f"SYN-{cif}"):
                self.add(f"Customer {cif}: number or contact data")
            if cif not in seeded and (not NAME.fullmatch(name) or not name.endswith(f"SYN{int(cif)}")):
                self.add(f"Customer {cif}: {name} is not a synthetic name")
            if risk == "HIGH":
                self.state.high_risk.add(cif)
            customers[cif] = status, date.fromisoformat(opened).toordinal(), (kind, name, risk)
        return customers

    def _check_account(self, account, customers):
        number, product = account.number, self.rules.products[account.product]
        self._used(f"{number[:3]}-{number[3:6]}", number[6:])
        status, opened, _ = customers.get(account.cif, (None, 0, None))
        if number[:3] != account.branch or number[3:6] != product["class"] or account.gl != product["controlGl"] or len(number) != 12 or \
                account.currency not in product["currencies"]:
            self.add(f"Account {number} does not fit {account.product}")
        # The core seed opens account 001400000006 before its customer.
        if status is None or opened > account.opened and not account.seeded or status == INACTIVE and account.final[0] != CLOSED:
            self.add(f"Account {number} does not fit its customer {account.cif}")

    def _check_seed(self, customers):
        for row in self.rules.seed["customers"]:
            found = customers.get(row["cifNo"])
            wanted = row["status"], date.fromisoformat(row["openedOn"]).toordinal(), (row["type"], row["name"], row["riskRating"])
            self.findings.compare("REFERENCE_DATA", f"Seed customer {row['cifNo']}", found, wanted)
        for row in self.rules.seed["accounts"]:
            account = self.state.accounts.get(row["accountNo"])
            wanted = (row["status"], row["restriction"], money(row["ledgerBalance"]), six(row["accruedInterest"]), money(row["accruedPosted"]),
                      None, date.fromisoformat(row["lastCustomerTxnOn"]).toordinal(), None)
            self.findings.compare("REFERENCE_DATA", f"Seed account {row['accountNo']}", account and account.final, wanted)
        for table, (key, fields) in SEEDED_PRODUCTS.items():
            found = {row[0]: row for row in self.data.rows(table)}
            for row in self.rules.seed[key]:
                wanted = [str(row[field]) for field in fields]
                self.findings.compare("REFERENCE_DATA", f"Seed row of {table}", found.get(wanted[0], [])[:len(fields)], wanted)
        for row in self.rules.seed["loans"]:
            wanted = [(money(item["principal"]), money(item["interest"])) for item in row["instalments"]]
            loan = self.state.loans.get(row["accountNo"])
            self.findings.compare("REFERENCE_DATA", f"Plan of seed loan {row['accountNo']}", loan and loan.plan, wanted)
        for number, contract in {**self.state.deposits, **self.state.loans}.items():
            product = self.rules.products[contract.account.product]
            found = [contract.rate] + ([contract.penalty_rate] if contract.account.kind == "LOAN" else [contract.months])
            wanted = [six(product["rate"])] + ([six(product["penaltyRate"])] if contract.account.kind == "LOAN" else [product["termMonths"]])
            self.findings.compare("MASTER_DATA", f"Terms of {number}", found, wanted)


def check_closing_state(data, state, business, findings):
    """Everything the journals lead to must be what the tables of the last date say."""
    for account in state.ordered:
        if account.state() != account.final:
            findings.add("DORMANCY" if account.state()[:1] + account.state()[6:] != account.final[:1] + account.final[6:] else "CLOSING_STATE",
                         f"{account.number}: replayed {account.state()}, account.csv says {account.final}")
    for deposit in state.deposits.values():
        findings.compare("TERM_DEPOSITS", deposit.account.number, deposit.final, deposit.state())
        if deposit.status == "ACTIVE" and deposit.principal != deposit.account.ledger:
            findings.add("TERM_DEPOSITS", f"{deposit.account.number}: principal and balance differ")
    _check_loans(data, state, findings)
    usage = [[number, channel, state.last_day, show(amount)] for (number, channel), amount in sorted(business.usage.items())]
    findings.compare("CLOSING_STATE", "channel_usage.csv", list(data.rows("channel_usage")), usage)
    _check_exceptions(data, business, findings)
    if business.orders.peek():
        findings.add("RAILS", f"{business.orders.peek()['order_id']} has no journal")
    for original, row in business.pending.values():
        if (row["status"], row["to_account_no"][-3:], row["resolved_at"]) != ("IN_DOUBT", "888", ""):
            findings.add("RAILS", f"{row['order_id']} is still open on {original}")
    for row in business.suspense.values():
        if (row["status"] == "OPEN") != (row["suspense_id"] in state.open_suspense):
            findings.add("SUSPENSE", f"{row['suspense_id']} is {row['status']}")
    for row in business.tills.values():
        if (row["status"] == "OPEN") != (row["till_id"] in state.tills):
            findings.add("TILLS", f"{row['till_id']} is {row['status']}")


def _day(ordinal):
    return date.fromordinal(ordinal).isoformat() if ordinal else ""


def _check_loans(data, state, findings):
    for row in data.rows("loan"):
        loan = state.loans[row[0]]
        findings.compare("LOANS", row[0], [money(row[7]), row[8]], [loan.payment, "PAID_OFF" if loan.is_paid_off else "ACTIVE"])
    rows = data.rows("loan_instalment")
    for loan in state.loans.values():
        for position, (principal, interest) in enumerate(loan.plan):
            paid_on, journal, late = loan.paid.get(position, (None, None, None))
            status = "PAID" if paid_on else "DUE" if position < loan.next else "CANCELLED" if loan.is_paid_off else "SCHEDULED"
            wanted = [loan.account.number, str(position + 1), add_months(loan.start, position + 1).isoformat(), show(principal), show(interest),
                      "" if late is None else show(late), status, _day(loan.recognised.get(position)), _day(paid_on), as_text(journal)]
            findings.compare("LOANS", f"Instalment {position + 1} of {loan.account.number}", next(rows, None), wanted)


def _check_exceptions(data, business, findings):
    rows = list(data.records("exception_item"))
    findings.compare("EXCEPTIONS", "Number of exceptions", len(rows), len(business.exceptions))
    for row, wanted in zip(rows, business.exceptions):
        if any(row[name] != value for name, value in wanted.items()):
            findings.add("EXCEPTIONS", f"{row['exception_id']}: found {row}, expected {wanted}")
        if (row["status"] == "RESOLVED") != bool(row["resolved_at"] and row["resolved_by"]):
            findings.add("EXCEPTIONS", f"{row['exception_id']}: {row['status']} without the matching resolution")
