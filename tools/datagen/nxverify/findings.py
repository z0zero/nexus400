"""Collects what is wrong, by check."""

CHECKS = {
    "FILES": "Every file of the manifest exists with its header, row count, size and SHA-256, keys ascend",
    "COUNTS": "Customers, accounts, transactions and journals match the profile and the manifest",
    "REFERENCE_DATA": "Catalogue, staff, billers, merchants, FX rates and core seed equal the contract",
    "MASTER_DATA": "Customers, accounts, virtual accounts and number series are consistent and their contact data are synthetic",
    "JOURNAL": "Journal numbers, dates, times, amounts, origin and lines follow the contract, only on business dates",
    "BALANCED": "Debits equal credits per currency and, after the inter-branch lines, per branch and currency",
    "INTERBRANCH_LINES": "GL 1900 lines are exactly those of SPEC section 3",
    "POSTING_RULES": "Lines and fees fit the transaction code",
    "NARRATIVES": "A narrative is the text of its request, and only the codes of SPEC section 3 have one",
    "BALANCE_CHAIN": "balance_after continues the previous balance of the account and never falls below zero",
    "ACCOUNT_USE": "Accounts are open, unrestricted, awake and funded beyond their holds when customers use them",
    "LIMITS": "Channel limits and rail ranges hold",
    "MAKER_CHECKER": "Permissions, authority, checkers and approvals fit every journal",
    "TILLS": "Till sessions, their cash and their differences agree with the journals",
    "RAILS": "Payment orders, settlements and rejections agree with the journals",
    "SUSPENSE": "Suspense items agree with the journals",
    "REVERSALS": "Reversals mirror a reversible journal once",
    "FX": "Deals use the rate of the date and the right side",
    "ACCRUALS": "Savings and term deposit interest is accrued as in SPEC section 6",
    "CAPITALISATION": "Month-end interest and tax are right and complete",
    "FEES": "Monthly fees are right and complete",
    "TERM_DEPOSITS": "Placements, maturities, rollovers and breaks follow the contract",
    "LOANS": "Plans, recognition, collection, penalty and payoff follow SPEC section 7",
    "YEAR_END": "Income and expense move to retained earnings",
    "DORMANCY": "Status and last customer transaction date agree with the journals",
    "RECONCILIATION": "All checks of SPEC section 9 pass at every batch and at the end",
    "SNAPSHOTS": "GL snapshots equal the balances of the journals",
    "BATCHES": "Batch runs, steps and reconciliation runs are complete and in order",
    "RISK_FLAGS": "Risk flags equal those of the rules in SPEC section 10",
    "EXCEPTIONS": "Exceptions equal the till differences and rail timeouts",
    "CLOSING_STATE": "Balances, accruals, usage, holds and products of the last date equal the replayed journals",
    "CONTROL_TOTALS": "Totals per currency and GL code equal the manifest",
}


class Findings:
    SHOWN = 5

    def __init__(self):
        self.count = dict.fromkeys(CHECKS, 0)
        self.examples = {name: [] for name in CHECKS}

    def add(self, check, text):
        self.count[check] += 1
        if len(self.examples[check]) < self.SHOWN:
            self.examples[check].append(text)

    def compare(self, check, what, found, wanted):
        if found != wanted:
            self.add(check, f"{what}: found {found}, expected {wanted}")

    @property
    def total(self):
        return sum(self.count.values())

    @property
    def failed(self):
        return [name for name, count in self.count.items() if count]

    def report(self):
        """One line per check and the first findings of each failed one."""
        width, lines = max(map(len, CHECKS)), []
        for name, meaning in CHECKS.items():
            lines.append(f"{'PASS' if not self.count[name] else 'FAIL'}  {name:<{width}}  {meaning}")
            lines += [f"      {example}" for example in self.examples[name]]
            if self.count[name] > self.SHOWN:
                lines.append(f"      and {self.count[name] - self.SHOWN:,} more")
        return "\n".join(lines)
