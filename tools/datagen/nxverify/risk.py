"""Risk rules of SPEC section 10, compared with risk_flag.csv."""
from .files import Cursor
from .rules import IDR, show


class Risk:
    def __init__(self, state, rules, findings, data):
        self.state, self.rules, self.findings = state, rules, findings
        self.flags = Cursor(data.rows("risk_flag"))
        self.begin_day()

    def begin_day(self):
        self.cash, self.debit_count = {}, {}

    def check(self, journal, debits):
        """debits holds the sum of the debit lines per account."""
        rules, found = self.rules, {}
        if journal.code in ("DEP", "WDL"):
            self._cash_rules(journal, found)
        for account, amount in debits.items():
            if not account.is_transactional:
                continue
            count = self.debit_count[account.number] = self.debit_count.get(account.number, 0) + 1
            if count >= rules.velocity:
                found.setdefault("R03_VELOCITY", (account, amount))
            if account.currency == IDR:
                if account.reactivated == self.state.today and amount >= rules.reactivated:
                    found.setdefault("R04_REACTIVATED", (account, amount))
                if account.cif in self.state.high_risk and amount >= rules.high_risk:
                    found.setdefault("R05_HIGH_RISK_CIF", (account, amount))
        for rule in sorted(found):
            self._compare(journal, rule, *found[rule])

    def _cash_rules(self, journal, found):
        number, amount = next((line[2], line[5]) for line in journal.lines if line[2])
        account = self.state.accounts[number]
        day = self.cash.setdefault((account.cif, journal.code), [])
        day.append(amount)
        if amount >= self.rules.large_cash:
            found["R01_LARGE_CASH"] = account, amount
        elif sum(day) >= self.rules.large_cash > max(day):
            found["R02_STRUCTURING"] = account, sum(day)

    def _compare(self, journal, rule, account, amount):
        row = self.flags.peek()
        wanted = [rule, str(journal.number), account.number, account.cif, show(amount), journal.day]
        if row is None or row[1:7] != wanted:
            self.findings.add("RISK_FLAGS", f"{journal}: {rule} is missing, the next flag is {row and row[:7]}")
            return
        self.flags.take()
        if row[9] != journal.posted_at or (row[7] == "OPEN") != (not row[10] and not row[11]):
            self.findings.add("RISK_FLAGS", f"{row[0]}: times or disposition are wrong")

    def finish(self):
        while row := self.flags.take():
            self.findings.add("RISK_FLAGS", f"{row[0]}: no rule asks for {row[1]} on NX{row[2]}")
