"""Replays a data set from its files alone and collects every finding."""
from collections import defaultdict
from datetime import date

from .business import Business
from .closing import MasterData, check_closing_state, check_reference_data
from .cycle import BATCH_HEADER, Cycle
from .files import Cursor, DataSet
from .findings import Findings
from .journals import read_journals
from .ledger import Ledger
from .people import People
from .risk import Risk
from .rules import Rules, money, show
from .state import CLOSED, DORMANT, INACTIVE, State

SIZES = {"demo": (100, 150, 1_000), "small": (1_000, 1_500, 10_000), "medium": (10_000, 15_000, 100_000),
         "large": (100_000, 150_000, 1_000_000)}
OPENING_GL = ("1010", "1030", "1110", "1120", "1130", "1140", "3010")


class Verifier:
    def __init__(self, folder, contracts):
        self.findings, self.rules = Findings(), Rules(contracts)
        self.data = DataSet(folder, self.findings)

    def run(self, report=lambda text: None):
        if not self.data.check_files():
            return self.findings
        self.journals = None
        try:
            self._replay(report)
        except (KeyError, IndexError, ValueError, TypeError, AttributeError) as problem:
            # Data so damaged that the replay cannot go on. Everything after this point is unchecked.
            place = self.journals and self.journals.peek()
            self.findings.add("JOURNAL", f"The replay stopped before {place or 'the first journal'}: {type(problem).__name__} {problem}")
        return self.findings

    def _replay(self, report):
        self._prepare()
        self._play_opening()
        for index, day in enumerate(self.days):
            self._play_day(index, day)
            report(f"{day}: {self.state.journals:,} journals, {self.findings.total:,} findings")
        self._finish()

    # ---- frame --------------------------------------------------------------------------------

    def _prepare(self):
        data, rules, findings = self.data, self.rules, self.findings
        business_date = date.fromisoformat(rules.seed["businessDate"])
        manifest = data.manifest["business"]
        self.opening, day = (date.fromisoformat(manifest[name]) for name in ("openingPosition", "firstBusinessDate"))
        if rules.next_business_day(self.opening) != day:
            findings.add("JOURNAL", f"{day} does not follow the opening position of {self.opening}")
        self.days = [day]
        while self.days[-1] < business_date:
            self.days.append(rules.next_business_day(self.days[-1]))
        findings.compare("COUNTS", "Business dates", manifest["businessDates"], len(self.days))
        findings.compare("REFERENCE_DATA", "business_day.csv", list(data.rows("business_day")),
                         [[business_date.isoformat(), "OPEN", self.days[-2].isoformat()]])
        check_reference_data(data, rules, findings)
        self.state = state = State(data, rules)
        state.last_day, state.today = business_date.isoformat(), self.opening.toordinal()
        self.customers = MasterData(data, state, rules, findings).check(self.opening)
        self.journals = Cursor(read_journals(data, findings))
        self.ledger = Ledger(state, rules, findings)
        self.people = People(state, rules, findings, data)
        self.business = Business(state, rules, findings, data, self.people)
        self.risk = Risk(state, rules, findings, data)
        self.cycle = Cycle(state, rules, findings, data, self.business, self.people, self._expect)
        self._set_opening_status()

    def _set_opening_status(self):
        """Status before the history, from the last customer transaction where it lies before the history."""
        product, first, opening = self.rules.products["SAV-REG"], self.days[0].toordinal(), self.opening.toordinal()
        restricted = {row["payload"].split('"')[3] for row in self.data.records("approval") if row["operation"] == "ACCOUNT_RESTRICT"
                      and row["status"] == "APPROVED"}
        for account in self.state.ordered:
            status, _, _, _, _, closed, last, reactivated = account.final
            if account.number in restricted:
                account.restriction = "NONE"
            if account.seeded:
                continue
            if closed and closed < first:
                account.status, account.closed, account.last = CLOSED, closed, last
            elif account.opened >= first:
                account.last = account.opened
            elif reactivated:
                account.status = INACTIVE
            elif last < first:
                account.last = last
                age = opening - last
                if account.is_transactional and age >= product["inactiveAfterDays"]:
                    account.status = DORMANT if age >= product["dormantAfterDays"] else INACTIVE
            if status in (INACTIVE, DORMANT) and last >= first:
                self.findings.add("DORMANCY", f"{account.number} is {status} although it was used in the history")

    # ---- opening position ---------------------------------------------------------------------

    def _play_opening(self):
        opened = set()
        while (journal := self.journals.peek()) and journal.code == "OPN":
            self.journals.take()
            for _, gl, number, _, _, _ in journal.business:
                if not number and gl not in OPENING_GL:
                    self.findings.add("POSTING_RULES", f"{journal}: GL {gl} does not belong into the opening position")
                elif number in opened or number and self.state.accounts[number].opened > self.opening.toordinal():
                    self.findings.add("ACCOUNT_USE", f"{journal}: {number} was opened twice or later")
                elif number:
                    opened.add(number)
            if (journal.day, journal.maker, journal.channel) != (self.opening.isoformat(), "SEED", "BATCH"):
                self.findings.add("JOURNAL", f"{journal}: is not part of the opening position")
            self.ledger.book(journal)
        self.cycle.open_books(self.opening, self.days[0])

    # ---- one date -----------------------------------------------------------------------------

    def _play_day(self, index, day):
        state, is_last = self.state, index == len(self.days) - 1
        state.today, self.text = day.toordinal(), day.isoformat()
        self.business.begin_day()
        self.risk.begin_day()
        self.cycle.run("SOD", day)
        while (journal := self.journals.peek()) and journal.day == self.text and not journal.is_batch and journal.maker != "SEED":
            self._play_business(self.journals.take())
        if is_last:
            return
        self.people.until(f"{self.text} 22:00:00")
        following = self.days[index + 1]
        self.cycle.following = following
        if index == len(self.days) - 2:
            self.cycle.take_over = self._take_over_seed
        self.cycle.run("EOD", day)
        if following.month != day.month:
            self.cycle.run("EOM", day)
        if following.year != day.year:
            self.cycle.run("EOY", day)
        while (journal := self.journals.peek()) and journal.day <= self.text:
            self.findings.add("JOURNAL", f"{journal}: no rule of the batches asks for it")
            self.ledger.book(self.journals.take())

    def _play_business(self, journal):
        approval = self.people.until(journal.posted_at, f"NX{journal.number}")
        request = self.business.check(journal, approval)
        self.ledger.book(journal)
        if journal.code in self.rules.initiated:
            self._leave_traces(journal, request.fee if request else 0)

    def _leave_traces(self, journal, fee=0):
        """Last customer activity, channel usage and risk flags of a customer transaction."""
        debits = {}
        for _, _, number, _, side, amount in journal.lines:
            if number:
                account = self.state.accounts[number]
                account.last = self.state.today
                if side == "D":
                    debits[account] = debits.get(account, 0) + amount
        for account, amount in debits.items():
            if amount > fee:
                key = account.number, journal.channel
                self.business.usage[key] = self.business.usage.get(key, 0) + amount - fee
        self.risk.check(journal, debits)

    def _expect(self, code, lines):
        """Takes the next journal, which must be this batch journal. Lines without an amount are left out."""
        journal = self.journals.peek()
        lines = [line for line in lines if line[5]]
        if journal is None or (journal.code, journal.day) != (code, self.cycle.text) or not journal.is_batch:
            self.findings.add("POSTING_RULES", f"{code} on {self.cycle.text} is missing: {lines[:2]}; the next journal is {journal}")
            return None
        self.journals.take()
        header = journal.maker, journal.checker, journal.channel, journal.origin, journal.approval, journal.till, journal.reversal_of
        if header != BATCH_HEADER:
            self.findings.add("JOURNAL", f"{journal}: header {header}")
        self.findings.compare("NARRATIVES", str(journal), journal.narrative, "")
        if journal.business != lines:
            different = next((pair for pair in zip(journal.business, lines) if pair[0] != pair[1]), (len(journal.business), len(lines)))
            self.findings.add("POSTING_RULES", f"{journal}: differs from the recomputed journal, first difference {different}")
        self.ledger.book(journal)
        if code in self.rules.initiated:
            self._leave_traces(journal)
        return journal.number

    def _take_over_seed(self):
        """The opening journals of the core seed follow the accruals of the date before the open one."""
        rules, state = self.rules, self.state
        for row in rules.seed["accounts"]:
            account = state.accounts[row["accountNo"]]
            account.joined, account.status = True, row["status"]
            account.accrued, account.posted = account.final[3], account.final[4]
            account.last = account.final[6]
        for wanted in rules.seed["journals"]:
            if wanted["businessDate"] == rules.seed["businessDate"]:
                continue
            lines = [(entry["branch"], entry["gl"], entry["accountNo"] or "", entry["currency"], entry["drCr"], money(entry["amount"]))
                     for entry in wanted["lines"]]
            journal = self.journals.take()
            found = journal.code, journal.maker, journal.channel, journal.origin, journal.narrative, journal.lines
            self.findings.compare("REFERENCE_DATA", str(journal), found,
                                  (wanted["txnCode"], wanted["maker"], wanted["channel"], wanted["originBranch"], wanted["narrative"], lines))
            self.ledger.book(journal)
        for row in rules.seed["termDeposits"]:
            deposit = state.deposits[row["accountNo"]]
            deposit.principal, deposit.start, deposit.maturity = deposit.final[:3]
        for row in rules.seed["loans"]:
            state.loans[row["accountNo"]].started = True

    # ---- end ----------------------------------------------------------------------------------

    def _finish(self):
        findings, state = self.findings, self.state
        while journal := self.journals.take():
            findings.add("JOURNAL", f"{journal}: posted after the open business date or out of place")
            self.ledger.book(journal)
        self.people.finish()
        self.risk.finish()
        self.cycle.finish()
        for name, difference in self.cycle.differences().items():
            if difference:
                findings.add("RECONCILIATION", f"{name} on the open business date differs by {show(difference)}")
        self._check_seed_day()
        check_closing_state(self.data, state, self.business, findings)
        self._check_counts()
        self._check_totals()

    def _check_seed_day(self):
        """The transfers of the core seed are the only movements of its accounts, so their balances equal the seed."""
        for row in self.rules.seed["accounts"]:
            account = self.state.accounts[row["accountNo"]]
            self.findings.compare("REFERENCE_DATA", f"Balance of seed account {account.number}", show(account.ledger), row["ledgerBalance"])

    def _check_counts(self):
        state, manifest, compare = self.state, self.data.manifest, self.findings.compare
        parameters, counts = manifest["parameters"], manifest["counts"]
        transactions = sum(count for code, count in state.by_code.items() if code in self.rules.initiated)
        sizes = self.customers, len(state.ordered), transactions
        compare("COUNTS", "Sizes", sizes, SIZES.get(parameters["profile"]) or
                (parameters["customers"], parameters["accounts"], parameters["financialTransactions"]))
        compare("COUNTS", "Sizes in the manifest", tuple(counts[name] for name in ("customers", "accounts", "financialTransactions")), sizes)
        compare("COUNTS", "Journals", (counts["journals"], counts["technicalJournals"]), (state.journals, state.journals - transactions))
        compare("COUNTS", "Journals by code", {**counts["financialTransactionsByCode"], **counts["technicalJournalsByCode"]}, state.by_code)
        compare("COUNTS", "Journals by channel", counts["journalsByChannel"], state.by_channel)
        compare("COUNTS", "Approvals by status", counts["approvalsByStatus"], state.approvals)
        sequences = {**dict.fromkeys(manifest["sequences"], 0), **self.data.last_numbers, "journal": state.last_journal}
        compare("COUNTS", "Last number of every sequence", manifest["sequences"], sequences)

    def _check_totals(self):
        currencies, codes = defaultdict(lambda: [0, 0]), defaultdict(lambda: [0, 0])
        for (_, gl, currency), (debits, credits) in self.state.cells.items():
            for total in (currencies[currency], codes[gl, currency]):
                total[0] += debits
                total[1] += credits
        found = self.data.manifest["controlTotals"]
        self.findings.compare("CONTROL_TOTALS", "Currencies", found["currencies"],
                              {currency: {"debits": show(debits), "credits": show(credits)} for currency, (debits, credits) in currencies.items()})
        self.findings.compare("CONTROL_TOTALS", "GL accounts", found["glAccounts"],
                              [{"glCode": gl, "currency": currency, "debits": show(debits), "credits": show(credits),
                                "balance": show(debits - credits)} for (gl, currency), (debits, credits) in sorted(codes.items())])
