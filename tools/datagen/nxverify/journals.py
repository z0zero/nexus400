"""Joins journal.csv and journal_line.csv while both are read once."""
from .files import Cursor
from .rules import money

INTERBRANCH = "1900"


class Journal:
    __slots__ = ("number", "code", "day", "value_day", "origin", "channel", "maker", "checker", "narrative", "approval", "reversal_of", "till",
                 "amount", "currency", "line_count", "posted_at", "lines", "balances", "business")

    def __init__(self, row):
        (number, self.code, self.day, self.value_day, self.origin, self.channel, self.maker, self.checker, self.narrative, self.approval,
         reversal_of, self.till, amount, self.currency, line_count, self.posted_at) = row
        self.number, self.reversal_of = int(number), int(reversal_of) if reversal_of else None
        self.amount, self.line_count = money(amount), int(line_count)
        self.lines, self.balances, self.business = [], [], []

    @property
    def is_batch(self):
        return self.maker == "BATCH"

    def __str__(self):
        return f"NX{self.number} {self.code} of {self.day}"


def read_journals(data, findings):
    """Yields journals with lines (branch, gl, account number, currency, side, amount) and their balance_after."""
    lines = Cursor(data.rows("journal_line"))
    for row in data.rows("journal"):
        journal = Journal(row)
        key = row[0]
        while (line := lines.peek()) and line[0] == key:
            _, line_no, day, branch, gl, account, currency, side, amount, balance = line
            lines.take()
            if int(line_no) != len(journal.lines) + 1:
                findings.add("JOURNAL", f"{journal}: line {line_no} follows line {len(journal.lines)}")
            if day != journal.day:
                findings.add("JOURNAL", f"{journal}: line {line_no} has the business date {day}")
            if bool(account) != bool(balance):
                findings.add("BALANCE_CHAIN", f"{journal}: line {line_no} needs an account and a balance together")
            journal.lines.append((branch, gl, account, currency, side, money(amount)))
            journal.balances.append(money(balance) if balance else None)
        while line and int(line[0]) < journal.number:
            findings.add("JOURNAL", f"Line {line[1]} belongs to journal {line[0]}, which does not exist")
            lines.take()
            line = lines.peek()
        journal.business = [line for line in journal.lines if line[1] != INTERBRANCH]
        yield journal
    while line := lines.take():
        findings.add("JOURNAL", f"Line {line[1]} belongs to journal {line[0]}, which does not exist")
