"""Checks that hold for every journal, and moves the balances."""
from .journals import INTERBRANCH
from .rules import HEAD_OFFICE, show


def interbranch_lines(lines):
    """The GL 1900 lines of SPEC section 3 for complete business lines."""
    net = {}
    for branch, _, _, currency, side, amount in lines:
        net[branch, currency] = net.get((branch, currency), 0) + (amount if side == "D" else -amount)
    return [(branch, INTERBRANCH, "", currency, "C" if value > 0 else "D", abs(value)) for (branch, currency), value in sorted(net.items())
            if value]


def is_balanced(lines, by_branch):
    net = {}
    for branch, _, _, currency, side, amount in lines:
        key = branch if by_branch else "", currency
        net[key] = net.get(key, 0) + (amount if side == "D" else -amount)
    return not any(net.values())


class Ledger:
    def __init__(self, state, rules, findings):
        self.state, self.rules, self.findings = state, rules, findings
        self.previous_time = ""

    def book(self, journal):
        """Checks the form of the journal and applies its lines."""
        findings, state, name = self.findings, self.state, str(journal)
        if journal.number != state.last_journal + 1:
            findings.add("JOURNAL", f"{name}: the number does not follow {state.last_journal}")
        if journal.value_day != journal.day:
            findings.add("JOURNAL", f"{name}: value date {journal.value_day}")
        if journal.posted_at < self.previous_time or not journal.posted_at.startswith(journal.day):
            findings.add("JOURNAL", f"{name}: posted at {journal.posted_at} after {self.previous_time}")
        self.previous_time = journal.posted_at
        self._check_lines(journal, name)
        for index, line in enumerate(journal.lines):
            self._apply(line, journal.balances[index], index + 1, name)
        state.last_journal = journal.number
        state.journals += 1
        state.by_code[journal.code] = state.by_code.get(journal.code, 0) + 1
        state.by_channel[journal.channel] = state.by_channel.get(journal.channel, 0) + 1

    def _check_lines(self, journal, name):
        findings, lines = self.findings, journal.lines
        if len(lines) < 2 or len(lines) != journal.line_count:
            findings.add("JOURNAL", f"{name}: {len(lines)} lines, the header says {journal.line_count}")
        if not is_balanced(journal.business, False):
            findings.add("BALANCED", f"{name}: debits and credits differ")
        if not is_balanced(lines, True):
            findings.add("BALANCED", f"{name}: debits and credits differ inside a branch")
        # A reversal repeats the lines of its original in their order, see SPEC section 3.
        if journal.code != "REV" and lines[len(journal.business):] != interbranch_lines(journal.business):
            findings.add("INTERBRANCH_LINES", f"{name}: unexpected GL {INTERBRANCH} lines")
        if lines:
            currency = lines[0][3]
            total = sum(line[5] for line in journal.business if line[4] == "D" and line[3] == currency)
            if (journal.amount, journal.currency) != (total, currency):
                findings.add("JOURNAL", f"{name}: the header says {show(journal.amount)} {journal.currency}, "
                                        f"the lines {show(total)} {currency}")

    def _apply(self, line, balance, position, name):
        branch, gl, number, currency, side, amount = line
        findings, rules = self.findings, self.rules
        if gl not in rules.gl or currency not in rules.units:
            findings.add("JOURNAL", f"{name}: line {position} has an unknown GL code or currency")
            return
        if amount <= 0 or amount % rules.units[currency]:
            findings.add("JOURNAL", f"{name}: line {position} has the amount {show(amount)} {currency}")
        if gl in rules.central and branch != HEAD_OFFICE:
            findings.add("JOURNAL", f"{name}: centralised GL {gl} at branch {branch}")
        if (gl in rules.control) != bool(number):
            findings.add("JOURNAL", f"{name}: line {position} on GL {gl} needs an account exactly when the GL is a control GL")
        cell = self.state.cells.setdefault((branch, gl, currency), [0, 0])
        cell[side == "C"] += amount
        if gl in ("1010", "1020") and side == "C" and cell[0] < cell[1]:
            findings.add("TILLS", f"{name}: GL {gl} at branch {branch} falls below zero")
        if number:
            self._chain(number, line, balance, position, name)

    def _chain(self, number, line, balance, position, name):
        branch, gl, _, currency, side, amount = line
        account = self.state.accounts.get(number)
        if account is None:
            self.findings.add("JOURNAL", f"{name}: account {number} does not exist")
            return
        if (account.branch, account.gl, account.currency) != (branch, gl, currency):
            self.findings.add("JOURNAL", f"{name}: line {position} does not fit account {number}")
        increases = (side == "D") == (account.kind == "LOAN")
        expected = account.ledger + (amount if increases else -amount)
        if balance is not None and balance != expected:
            self.findings.add("BALANCE_CHAIN", f"{name}: line {position} leaves {show(balance)} on {number}, expected {show(expected)}")
        if expected < 0:
            self.findings.add("BALANCE_CHAIN", f"{name}: account {number} falls to {show(expected)}")
        account.ledger = expected if balance is None else balance
