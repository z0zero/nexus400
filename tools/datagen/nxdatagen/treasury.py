"""Head office work through manual journals: vault logistics, funding of the settlement accounts, billers, tax and expenses."""
from .bank import CREDIT, DEBIT, HEAD_OFFICE
from .money import HUNDREDTHS

MILLION_RUPIAH = 1_000_000 * HUNDREDTHS
RESERVE = "1130"  # the settlement account that funds everything else


class Treasury:
    def __init__(self, services, profile, stream):
        self.services, self.bank, self.stream = services, services.bank, stream
        self.idr = self.bank.contract.idr
        self.maker = self.bank.contract.staff("FINANCE")[0]
        daily = profile.transactions // 80
        self.till_float = (40 if profile.transactions < 50_000 else 200) * MILLION_RUPIAH
        self.vault = 6 * self.till_float + daily * MILLION_RUPIAH // 5 + 1_000 * MILLION_RUPIAH
        # GL 1030 is not open to manual journals, so the opening position has to last for the whole history.
        self.atm_cash = 2_000 * MILLION_RUPIAH + profile.transactions * 250_000 * HUNDREDTHS
        self.settlement = {"1110": 20_000 * MILLION_RUPIAH + daily * 4 * MILLION_RUPIAH, "1120": 10_000 * MILLION_RUPIAH + daily * MILLION_RUPIAH,
                           "1140": 1_000 * MILLION_RUPIAH + daily * MILLION_RUPIAH}

    def balance(self, branch, gl):
        return self.bank.gl_balance(branch, gl, self.idr)

    def _post(self, lines, narrative):
        """lines are (branch, gl, signed amount); a positive amount is a debit. The reserve account takes the other side."""
        lines = [(branch, gl, DEBIT if amount > 0 else CREDIT, abs(amount)) for branch, gl, amount in lines if amount]
        net = sum(amount if side == DEBIT else -amount for _, _, side, amount in lines)
        if not lines:
            return
        if net:
            lines.append((HEAD_OFFICE, RESERVE, CREDIT if net > 0 else DEBIT, abs(net)))
        self.services.manual_journal(lines, narrative, self.maker)

    def morning(self):
        """Tops up what fell below half of its target and takes away what grew above twice the target."""
        moves = [(branch, "1010", self._gap(branch, "1010", self.vault)) for branch in range(1, len(self.bank.contract.branches))]
        self._post(moves, "Cash logistics between vaults and central bank")
        self._post([(HEAD_OFFICE, gl, self._gap(HEAD_OFFICE, gl, target)) for gl, target in self.settlement.items()],
                   "Funding of settlement accounts")

    def _gap(self, branch, gl, target):
        balance = self.balance(branch, gl)
        if target // 2 <= balance <= 2 * target:
            return 0
        gap = target - balance
        return gap - gap % MILLION_RUPIAH

    def pay_billers(self):
        self._post([(HEAD_OFFICE, "2400", -self.balance(HEAD_OFFICE, "2400"))], "Settlement with billers")

    def remit_tax(self):
        branches = range(1, len(self.bank.contract.branches))
        self._post([(branch, "2200", -self.balance(branch, "2200")) for branch in branches], "Remittance of withholding tax")

    def book_expenses(self):
        """Rent, salaries and utilities of the bank itself, in proportion to nothing but a plausible size."""
        branches = range(1, len(self.bank.contract.branches))
        self._post([(branch, "5900", self.stream.between(60, 240) * MILLION_RUPIAH) for branch in branches], "Operating expenses of the month")
