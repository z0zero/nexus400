"""Writes the tables that hold the state on the open business date, and the figures of the manifest."""
from collections import defaultdict
from datetime import date

from . import FORMAT
from .bank import CLOSED, RESTRICTIONS, STATUS, iso
from .money import cents, millionths, money, signed_money, six_places


class Closing:
    def __init__(self, bank, services, population, history, profile):
        self.bank, self.services, self.population, self.history, self.profile = bank, services, population, history, profile
        self.contract, self.output, self.batches = bank.contract, bank.output, services.batches

    def write(self):
        self._write_catalogue()
        self._write_customers()
        self._write_accounts()
        self._write_deposits()
        self._write_loans()
        self._write_open_items()
        for till in self.services.till_of.values():
            self.services.write_till(till)
        for series, last in sorted(self.population.series.items()):
            self.output["number_series"].row(series, last)
        days = self.history.days
        self.output["business_day"].row(days.days[-1], "OPEN", days.days[-2])

    # ---- reference data -----------------------------------------------------------------------

    def _write_catalogue(self):
        contract, output, seed = self.contract, self.output, self.contract.seed
        for row in contract.branches:
            output["branch"].row(row["code"], row["name"], row["city"], row["kind"])
        for row in contract.currency_rows:
            output["currency"].row(row["code"], row["name"], row["postingScale"])
        for row in contract.gl_accounts:
            output["gl_account"].row(row["code"], row["name"], row["class"], flag(row["centralised"]), flag(row["manual"]))
        for row in contract.txn_codes:
            output["txn_code"].row(row["code"], row["name"], flag(row["customerInitiated"]), flag(row["reversible"]))
        for row in contract.product_rows:
            output["product"].row(row["code"], row["name"], row["class"], row["kind"], row["controlGl"], row.get("minBalance", "0.00"))
        for row in contract.parameters:
            output["parameter"].row(row["key"], row["value"], row["type"], row.get("min"), row.get("max"), row["description"])
        for row in seed["users"]:
            output["app_user"].row(row["userId"], row["name"], row["role"], row["branch"])
        for row in seed["billers"]:
            output["biller"].row(row["billerCode"], row["name"])
        for row in seed["merchants"]:
            output["merchant"].row(row["merchantId"], row["name"], row["city"])
        for (currency, day), rates in sorted(self.history.rates.items()):
            output["fx_rate"].row(contract.currency_codes[currency], day, *map(six_places, rates))

    # ---- customers and accounts ---------------------------------------------------------------

    def _write_customers(self):
        output, codes = self.output["customer"], self.contract.branch_codes
        contacts = {row["cifNo"]: (row["email"], row["phone"]) for row in self.contract.seed["customers"]}
        for customer in self.population.customers:
            email, phone = contacts.get(customer.cif) or (f"cif{customer.cif}@example.invalid", f"SYN-{customer.cif}")
            output.row(customer.cif, codes[customer.branch], customer.name, "CORPORATE" if customer.corporate else "INDIVIDUAL",
                       customer.risk, customer.status, email, phone, iso(customer.opened))

    def _write_accounts(self):
        bank, contract, output = self.bank, self.contract, self.output["account"]
        for account in range(len(bank.number)):
            output.row(bank.number[account], bank.cif[bank.owner[account]], contract.branch_codes[bank.branch[account]],
                       contract.products[bank.product[account]].code, bank.gl[account], contract.currency_codes[bank.currency[account]],
                       STATUS[bank.status[account]], RESTRICTIONS[bank.restriction[account]], money(bank.ledger[account]),
                       six_places(bank.accrued[account]), money(bank.posted[account]), iso(bank.opened[account]),
                       iso(bank.closed[account]) if bank.status[account] == CLOSED else None, iso(bank.last[account]),
                       iso(bank.reactivated[account]))
        for number, name, account, status in self.population.virtual_accounts:
            self.output["virtual_account"].row(number, name, account.number, status)
        for identifier, account, amount, reason, status, placed_by, placed_at, released_by, released_at in self.services.holds:
            self.output["account_hold"].row(identifier, bank.number[account], money(amount), reason, status, placed_by, placed_at,
                                            released_by, released_at)
        for (account, channel), amount in sorted(bank.usage.items()):
            self.output["channel_usage"].row(bank.number[account], channel, bank.day_text, money(amount))

    # ---- products -----------------------------------------------------------------------------

    def _write_deposits(self):
        rows = [(deposit.account.number, deposit.linked.number, money(deposit.principal), six_places(deposit.product.rate),
                 deposit.product.term, iso(deposit.start), iso(deposit.maturity), deposit.instruction, deposit.status, deposit.rollovers)
                for deposit in self.population.deposits]
        rows += [(row["accountNo"], row["linkedAccountNo"], row["principal"], row["rate"], row["termMonths"], row["startDate"],
                  row["maturityDate"], row["instruction"], row["status"], 0) for row in self.contract.seed["termDeposits"]]
        for row in sorted(rows):
            self.output["term_deposit"].row(*row)

    def _write_loans(self):
        """The loan of the core seed has the lowest number, so its rows come first in both files."""
        bank, product, loans, instalments = self.bank, self.batches.product, self.output["loan"], self.output["loan_instalment"]
        seeded = [(row["accountNo"], self._write_seed_loan, row) for row in self.contract.seed["loans"]]
        generated = [(bank.number[book.account], self._write_loan, book) for book in self.batches.loans]
        for _, write, item in sorted(seeded + generated, key=lambda entry: entry[0]):
            write(item, product, loans, instalments)

    @staticmethod
    def _write_seed_loan(row, _, loans, instalments):
        loans.row(row["accountNo"], row["settlementAccountNo"], row["principal"], row["rate"], row["penaltyRate"], row["termMonths"],
                  row["startDate"], row["payment"], row["status"])
        for item in row["instalments"]:
            instalments.row(row["accountNo"], item["number"], item["dueDate"], item["principal"], item["interest"], None, item["status"],
                            None, None, None)

    def _write_loan(self, book, product, loans, instalments):
        bank, loan = self.bank, book.loan
        number = bank.number[book.account]
        loans.row(number, bank.number[book.settlement], money(loan.principal), six_places(product.rate), six_places(product.penalty_rate),
                  loan.months, book.start, money(book.payment), "PAID_OFF" if book.paid_off else "ACTIVE")
        for position, (principal, interest) in enumerate(book.rows):
            paid_on, journal, late = book.paid.get(position, (None, None, None))
            status = "PAID" if paid_on else "DUE" if position < book.next else "CANCELLED" if book.paid_off else "SCHEDULED"
            instalments.line(f"{number},{position + 1},{book.due_date(position)},{money(principal)},{money(interest)},"
                             f"{'' if late is None else money(late)},{status},{iso(book.recognised.get(position)) or ''},{iso(paid_on) or ''},"
                             f"{journal or ''}\n")

    # ---- open items ---------------------------------------------------------------------------

    def _write_open_items(self):
        for order in self.services.orders:
            self.output["payment_order"].line(order.row(self.bank.number[order.source]))
        for item in self.services.suspense:
            self.output["suspense_item"].row(item.id, item.rail, item.to_account, money(item.amount), "IDR", item.reason, item.sender_bank,
                                             item.sender, "RESOLVED" if item.resolution else "OPEN", item.journal, item.resolution, item.day,
                                             item.created, item.resolved)
        for item in self.bank.exceptions:
            self.output["exception_item"].row(*item)

    # ---- manifest -----------------------------------------------------------------------------

    def manifest(self, files):
        bank, contract, profile, days = self.bank, self.contract, self.profile, self.history.days
        initiated = {code: count for code, count in bank.by_code.items() if code in contract.customer_initiated}
        return {
            "format": FORMAT,
            "synthetic": True,
            "parameters": {"profile": profile.name, "seed": profile.seed, "customers": profile.customers, "accounts": profile.accounts,
                           "financialTransactions": profile.transactions, "openTills": profile.open_tills},
            "definitions": {
                "financialTransaction": "A journal whose transaction code is customerInitiated in contracts/catalog/txn-codes.json",
                "technicalJournal": "Every other journal: opening position, tills, settlements, reversals, manual and batch journals",
                "coreSeed": "The customers, accounts and journals of contracts/fixtures/seed-core.json are included in every count"},
            "contracts": contract.digests,
            "business": {"openingPosition": days.opening.isoformat(), "firstBusinessDate": days.days[0].isoformat(),
                         "businessDate": days.days[-1].isoformat(), "previousBusinessDate": days.days[-2].isoformat(),
                         "businessDates": len(days.days), "dayState": "OPEN", "dormancyAppliedOn": days.days[-2].isoformat(),
                         "accrualRowsFrom": days.days[self.batches.last_month_end() + 1].isoformat()},
            "counts": {"customers": len(self.population.customers), "accounts": len(bank.number), "financialTransactions": bank.transactions,
                       "technicalJournals": bank.journal_no - bank.transactions, "journals": bank.journal_no,
                       "financialTransactionsByCode": initiated,
                       "technicalJournalsByCode": {code: count for code, count in bank.by_code.items() if code not in initiated},
                       "journalsByChannel": dict(bank.by_channel), "approvalsByStatus": dict(bank.approvals)},
            "controlTotals": {"currencies": self._currency_totals(), "glAccounts": self._gl_totals()},
            "sequences": {"journal": bank.journal_no, **{prefix: bank.counters[prefix] for prefix in
                                                         ("AP", "BR", "EX", "HD", "PO", "RC", "RF", "SU", "TL")}},
            "files": files,
        }

    def _currency_totals(self):
        totals = defaultdict(lambda: [0, 0])
        for (_, _, currency), (debit, credit) in self.bank.cells.items():
            totals[currency][0] += debit
            totals[currency][1] += credit
        return {self.contract.currency_codes[currency]: {"debits": money(debit), "credits": money(credit)}
                for currency, (debit, credit) in totals.items()}

    def _gl_totals(self):
        """One entry per GL code and currency over all branches. balance is debit minus credit."""
        totals = defaultdict(lambda: [0, 0])
        for (_, gl, currency), (debit, credit) in self.bank.cells.items():
            totals[gl, currency][0] += debit
            totals[gl, currency][1] += credit
        return [{"glCode": gl, "currency": self.contract.currency_codes[currency], "debits": money(debit), "credits": money(credit),
                 "balance": signed_money(debit - credit)} for (gl, currency), (debit, credit) in sorted(totals.items())]


def flag(value):
    return "true" if value else "false"


def seed_balances_agree(bank, contract, accounts):
    """The seeded accounts end with exactly the state of the core seed."""
    for row in contract.seed["accounts"]:
        account = accounts[row["accountNo"]]
        found = (bank.ledger[account], bank.accrued[account], bank.posted[account], bank.last[account], STATUS[bank.status[account]])
        wanted = (cents(row["ledgerBalance"]), millionths(row["accruedInterest"]), cents(row["accruedPosted"]),
                  date.fromisoformat(row["lastCustomerTxnOn"]).toordinal(), row["status"])
        if found != wanted:
            return False
    return True
