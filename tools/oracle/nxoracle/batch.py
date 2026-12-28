"""Day and period batches (SPEC sections 6, 7 and 8)."""
import hashlib
from collections import defaultdict
from datetime import date
from types import SimpleNamespace as Record

from .bank import HEAD_OFFICE, TRANSACTIONAL, compact_json, require
from .money import D, ZERO, half_up, plus_months, simple_interest, to_posting

BATCH = Record(origin=HEAD_OFFICE, maker="BATCH", checker=None, channel="BATCH")


def prepare(bank, command):
    """Checks of BATCH_RUN. Returns the apply() that executes or resumes the run."""
    kind, day = command.payload["kind"], date.fromisoformat(command.payload["businessDate"])
    fault = command.payload.get("failAtStep")
    run = bank.batch_runs.get((kind, day))
    require(not is_completed(bank, kind, day), "BATCH_ALREADY_COMPLETED")
    if run is None:
        expected = bank.calendar.next(bank.today) if kind == "SOD" else bank.today
        require(day == expected and bank.calendar.is_business_day(day), "NOT_BUSINESS_DAY")
        require(predecessors_done(bank, kind, day), "BATCH_SEQUENCE")
        run = Record(id=None, kind=kind, date=day, done=[], status="NEW")
    if kind == "EOD" and "PRECHECK" not in run.done and fault != "PRECHECK":
        require(all(t.status == "CLOSED" for t in bank.tills), "TILLS_STILL_OPEN")

    def apply():
        run.id = run.id or bank.new_id("BR")
        bank.batch_runs[kind, day] = run
        for name, step in STEPS[kind]:
            if name in run.done:
                continue
            if name == fault:
                run.status = "FAILED"
                return outcome(run, "FAILED", "BATCH_STEP_FAILED")
            step(bank, run)
            run.done.append(name)
        run.status = "COMPLETED"
        return outcome(run, "COMPLETED", None)
    return apply


def outcome(run, status, error):
    return {"status": status, "reference": None, "error": error,
            "result": {"runId": run.id, "runStatus": run.status, "steps": list(run.done)}}


def is_completed(bank, kind, day):
    run = bank.batch_runs.get((kind, day))
    return run is not None and run.status == "COMPLETED"


def predecessors_done(bank, kind, day):
    if kind == "EOD":
        return bank.day_state == "OPEN"
    closing = bank.today
    chain = ["EOD"]
    if bank.calendar.is_month_end(closing):
        chain.append("EOM")
    if bank.calendar.is_year_end(closing):
        chain.append("EOY")
    if kind == "SOD":
        return all(is_completed(bank, k, closing) for k in chain)
    return kind in chain and all(is_completed(bank, k, closing) for k in chain[:chain.index(kind)])


def transactional(bank, *statuses):
    return [a for _, a in sorted(bank.accounts.items()) if a.kind in TRANSACTIONAL and a.status in statuses]


# ---- end of day ------------------------------------------------------------------------------------

def eod_precheck(bank, run):
    """The day leaves OPEN, and an order still without an answer becomes doubtful."""
    bank.day_state = "CLOSING"
    for order in bank.orders.values():
        if order.status == "SENT":
            order.status = "IN_DOUBT"
            bank.open_exception("RAIL_TIMEOUT", order.id)


def expire_approvals(bank, run):
    for approval in bank.approvals.values():
        if approval.status == "PENDING":
            approval.status = "EXPIRED"


def loan_autodebit(bank, run):
    from .operations import collect_instalment, instalment_total
    for _, loan in sorted(bank.loans.items()):
        for row in [r for r in loan.instalments if r.status == "DUE"]:
            source, total = bank.accounts[loan.settlement], instalment_total(bank, loan, row)
            if source.status != "ACTIVE" or source.restriction in ("DEBIT", "ALL") or bank.available(source) < total:
                break  # a later instalment is never paid before an earlier one
            collect_instalment(bank, BATCH, loan, row, source)


def set_accrual(account, accrued):
    """Store the running total and return the change of its posted (rounded) figure."""
    posted = to_posting(accrued, account.currency)
    delta = posted - account.posted
    account.accrued, account.posted = accrued, posted
    return delta


def post_accruals(bank, code, expense_gl, deltas):
    """A negative total, possible only when a scenario starts before the seeded accruals, changes the sides."""
    for (branch, currency), total in sorted(deltas.items()):
        debit, credit = (expense_gl, "2100") if total >= 0 else ("2100", expense_gl)
        bank.post(BATCH, code, [bank.gl_line("D", debit, abs(total), branch, currency), bank.gl_line("C", credit, abs(total), branch, currency)])


def savings_accrual(bank, run):
    days = (bank.calendar.next(bank.today) - bank.today).days
    deltas = defaultdict(lambda: ZERO)
    for account in transactional(bank, "ACTIVE", "INACTIVE", "DORMANT"):
        if account.ledger > 0:
            tiers = bank.products[account.product]["rateTiers"]
            rate = max((D(t["minBalance"]), D(t["rate"])) for t in tiers if D(t["minBalance"]) <= account.ledger)[1]
            interest = half_up(simple_interest(account.ledger, rate, days), 6)
            deltas[account.branch, account.currency] += set_accrual(account, account.accrued + interest)
    post_accruals(bank, "ACS", "5010", deltas)


def td_accrual(bank, run):
    deltas = defaultdict(lambda: ZERO)
    for number, deposit in sorted(bank.deposits.items()):
        if deposit.status == "ACTIVE":
            account = bank.accounts[number]
            elapsed = (min(bank.calendar.next(bank.today), deposit.maturity) - deposit.start).days
            accrued = half_up(simple_interest(deposit.principal, deposit.rate, elapsed), 6)
            deltas[account.branch, account.currency] += set_accrual(account, accrued)
    post_accruals(bank, "ACT", "5020", deltas)


def dormancy(bank, run):
    """The last customer transaction date is day 1, so the business date itself has the number of days between plus one."""
    for account in transactional(bank, "ACTIVE", "INACTIVE"):
        product, day_number = bank.products[account.product], (bank.today - account.last_activity).days + 1
        if day_number > product["dormantAfterDays"]:
            account.status = "DORMANT"
        elif day_number > product["inactiveAfterDays"]:
            account.status = "INACTIVE"


def reconcile(bank, run):
    bank.reconcile()


def gl_snapshot(bank, run):
    bank.gl_snapshots[run.kind, run.date] = {k: v for k, v in bank.gl.items() if v}


def sealed_text(previous, records):
    """The previous digest and one line per audit record. Null values are left out."""
    return "\n".join([previous] + [compact_json({k: v for k, v in r.items() if v is not None}) for r in records])


def audit_seal(bank, run):
    previous = bank.audit_seals[-1][1] if bank.audit_seals else ""
    text = sealed_text(previous, bank.audit[bank.sealed_records:])
    bank.sealed_records = len(bank.audit)
    bank.audit_seals.append((run.date, hashlib.sha256(text.encode()).hexdigest()))


def close_day(bank, run):
    bank.day_state = "CLOSED"


# ---- end of month and year -------------------------------------------------------------------------

def period_precheck(bank, run):
    """The predecessor and period checks already ran before the step."""


def interest_capitalisation(bank, run):
    for account in transactional(bank, "ACTIVE", "INACTIVE", "DORMANT"):
        gross = account.posted
        tax = bank.interest_tax(gross, account.currency, account.ledger)
        bank.post(BATCH, "INC", [
            bank.gl_line("D", "2100", gross, account.branch, account.currency), bank.account_line("C", account, gross),
            bank.account_line("D", account, tax), bank.gl_line("C", "2200", tax, account.branch, account.currency)])
        account.accrued = account.posted = ZERO


def monthly_fee(bank, run):
    for account in transactional(bank, "ACTIVE"):
        fee = min(D(bank.products[account.product]["monthlyFee"]), max(bank.available(account), ZERO))
        bank.post(BATCH, "FEE", [bank.account_line("D", account, fee), bank.gl_line("C", "4010", fee, account.branch, account.currency)])


def pl_close(bank, run):
    books = sorted({(branch, currency) for (branch, _, currency), value in bank.gl.items() if value})
    for branch, currency in books:
        lines, net = [], ZERO
        for wanted in ("INCOME", "EXPENSE"):
            for gl, info in sorted(bank.gl_accounts.items()):
                balance = bank.gl.get((branch, gl, currency), ZERO)
                if info["class"] == wanted and balance:
                    lines.append(bank.gl_line("C" if balance > 0 else "D", gl, abs(balance), branch, currency))
                    net += balance
        if net:
            lines.append(bank.gl_line("D" if net > 0 else "C", "3020", abs(net), branch, currency))
        bank.post(BATCH, "YEC", lines)


# ---- start of day ----------------------------------------------------------------------------------

def roll_date(bank, run):
    bank.today, bank.day_state = run.date, "OPENING"


def td_maturity(bank, run):
    for number, deposit in sorted(bank.deposits.items()):
        if deposit.status != "ACTIVE" or deposit.maturity > bank.today:
            continue
        account, linked = bank.accounts[number], bank.accounts[deposit.linked]
        gross, tax = account.posted, bank.interest_tax(account.posted, "IDR", deposit.principal)
        target = account if deposit.instruction == "ROLLOVER_ALL" else linked
        lines = [bank.gl_line("D", "2100", gross, account.branch), bank.account_line("C", target, gross),
                 bank.account_line("D", target, tax), bank.gl_line("C", "2200", tax, account.branch)]
        if deposit.instruction == "PAYOUT":
            lines += [bank.account_line("D", account, deposit.principal), bank.account_line("C", linked, deposit.principal)]
        bank.post(BATCH, "TDM", lines)
        account.accrued = account.posted = ZERO
        if deposit.instruction == "PAYOUT":
            deposit.status, account.status = "MATURED", "CLOSED"
            continue
        if deposit.instruction == "ROLLOVER_ALL":
            deposit.principal += gross - tax
        product = bank.products[account.product]
        deposit.rate, deposit.start = D(product["rate"]), deposit.maturity
        deposit.maturity = plus_months(deposit.start, product["termMonths"])


def loan_due(bank, run):
    for number, loan in sorted(bank.loans.items()):
        for row in loan.instalments:
            if row.status == "SCHEDULED" and row.due <= bank.today:
                row.status, row.recognised = "DUE", bank.today
                bank.post(BATCH, "LNI", [bank.gl_line("D", "1210", row.interest, number[:3]), bank.gl_line("C", "4020", row.interest, number[:3])])


def open_day(bank, run):
    bank.day_state = "OPEN"


STEPS = {
    "EOD": [("PRECHECK", eod_precheck), ("EXPIRE_APPROVALS", expire_approvals), ("LOAN_AUTODEBIT", loan_autodebit),
            ("SAVINGS_ACCRUAL", savings_accrual), ("TD_ACCRUAL", td_accrual), ("DORMANCY", dormancy), ("RECONCILE", reconcile),
            ("GL_SNAPSHOT", gl_snapshot), ("AUDIT_SEAL", audit_seal), ("CLOSE_DAY", close_day)],
    "EOM": [("PRECHECK", period_precheck), ("INTEREST_CAPITALISATION", interest_capitalisation), ("MONTHLY_FEE", monthly_fee),
            ("RECONCILE", reconcile), ("GL_SNAPSHOT", gl_snapshot)],
    "EOY": [("PRECHECK", period_precheck), ("PL_CLOSE", pl_close), ("RECONCILE", reconcile), ("GL_SNAPSHOT", gl_snapshot)],
    "SOD": [("PRECHECK", period_precheck), ("ROLL_DATE", roll_date), ("TD_MATURITY", td_maturity), ("LOAN_DUE", loan_due),
            ("OPEN_DAY", open_day)],
}
