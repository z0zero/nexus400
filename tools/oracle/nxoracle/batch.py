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
        require(day == expected and bank.calendar.is_business_day(day), "NOT_BUSINESS_DAY", "businessDate")
        require(predecessors_done(bank, kind, day), "BATCH_SEQUENCE")
        steps = [Record(name=name, status="PENDING", items=0, journals=0) for name, _ in STEPS[kind]]
        run = Record(id=None, kind=kind, date=day, steps=steps, attempts=0, status="NEW")
    if kind == "EOD" and run.steps[0].status != "COMPLETED" and fault != "PRECHECK":
        require(all(t.status == "CLOSED" for t in bank.tills), "TILLS_STILL_OPEN")

    def apply():
        run.id = run.id or bank.new_id("BR")
        run.attempts += 1
        bank.batch_runs[kind, day] = run
        for step in [s for s in run.steps if s.status != "COMPLETED"]:
            if step.name == fault:
                run.status = step.status = "FAILED"
                return outcome(run, "BATCH_STEP_FAILED")
            posted = len(bank.journals)
            step.items = dict(STEPS[kind])[step.name](bank, run)
            step.journals, step.status = len(bank.journals) - posted, "COMPLETED"
        run.status = "COMPLETED"
        return outcome(run, None)
    return apply


def outcome(run, error):
    """The run and its answer belong to the date the command names, also while the bank is still on the day before."""
    steps = [{"step": s.name, "status": s.status, "itemCount": s.items, "journalCount": s.journals} for s in run.steps]
    return {"status": run.status, "reference": None, "error": error, "businessDate": str(run.date),
            "result": {"runId": run.id, "runStatus": run.status, "steps": steps}}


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
# Every step returns the number of records it handled, whether or not they led to a journal.

def eod_precheck(bank, run):
    """The day leaves OPEN, and an order still without an answer becomes doubtful."""
    bank.day_state = "CLOSING"
    unanswered = [order for order in bank.orders.values() if order.status == "SENT"]
    for order in unanswered:
        order.status = "IN_DOUBT"
        bank.open_exception("RAIL_TIMEOUT", order.id)
    return 1 + len(unanswered)


def expire_approvals(bank, run):
    pending = [approval for approval in bank.approvals.values() if approval.status == "PENDING"]
    for approval in pending:
        approval.status = "EXPIRED"
    return len(pending)


def loan_autodebit(bank, run):
    from .operations import collect_instalment, instalment_total
    collected = 0
    for _, loan in sorted(bank.loans.items()):
        for row in [r for r in loan.instalments if r.status == "DUE"]:
            source, total = bank.accounts[loan.settlement], instalment_total(bank, loan, row)
            if source.status != "ACTIVE" or source.restriction in ("DEBIT", "ALL") or bank.available(source) < total:
                break  # a later instalment is never paid before an earlier one
            collect_instalment(bank, BATCH, loan, row, source)
            collected += 1
    return collected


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
    earning = [a for a in transactional(bank, "ACTIVE", "INACTIVE", "DORMANT") if a.ledger > 0]
    for account in earning:
        tiers = bank.products[account.product]["rateTiers"]
        rate = max((D(t["minBalance"]), D(t["rate"])) for t in tiers if D(t["minBalance"]) <= account.ledger)[1]
        interest = half_up(simple_interest(account.ledger, rate, days), 6)
        deltas[account.branch, account.currency] += set_accrual(account, account.accrued + interest)
    post_accruals(bank, "ACS", "5010", deltas)
    return len(earning)


def td_accrual(bank, run):
    deltas = defaultdict(lambda: ZERO)
    active = [deposit for _, deposit in sorted(bank.deposits.items()) if deposit.status == "ACTIVE"]
    for deposit in active:
        account = bank.accounts[deposit.no]
        elapsed = (min(bank.calendar.next(bank.today), deposit.maturity) - deposit.start).days
        accrued = half_up(simple_interest(deposit.principal, deposit.rate, elapsed), 6)
        deltas[account.branch, account.currency] += set_accrual(account, accrued)
    post_accruals(bank, "ACT", "5020", deltas)
    return len(active)


def dormancy(bank, run):
    """The last customer transaction date is day 1, so the business date itself has the number of days between plus one."""
    changed = 0
    for account in transactional(bank, "ACTIVE", "INACTIVE"):
        product, day_number, before = bank.products[account.product], (bank.today - account.last_activity).days + 1, account.status
        if day_number > product["dormantAfterDays"]:
            account.status = "DORMANT"
        elif day_number > product["inactiveAfterDays"]:
            account.status = "INACTIVE"
        changed += account.status != before
    return changed


def reconcile(bank, run):
    return len(bank.reconcile())


def gl_snapshot(bank, run):
    snapshot = bank.gl_snapshots[run.kind, run.date] = {k: v for k, v in bank.gl.items() if v}
    return len(snapshot)


def sealed_text(previous, records):
    """The previous digest and one line per audit record. Null values are left out."""
    return "\n".join([previous] + [compact_json({k: v for k, v in r.items() if v is not None}) for r in records])


def audit_seal(bank, run):
    previous = bank.audit_seals[-1][1] if bank.audit_seals else ""
    records = bank.audit[bank.sealed_records:]
    bank.sealed_records = len(bank.audit)
    bank.audit_seals.append((run.date, hashlib.sha256(sealed_text(previous, records).encode()).hexdigest()))
    return len(records)


def close_day(bank, run):
    bank.day_state = "CLOSED"
    return 1


# ---- end of month and year -------------------------------------------------------------------------

def period_precheck(bank, run):
    """The predecessor and period checks already ran before the step."""
    return 1


def interest_capitalisation(bank, run):
    earning = [a for a in transactional(bank, "ACTIVE", "INACTIVE", "DORMANT") if a.accrued]
    for account in earning:
        gross = account.posted
        tax = bank.interest_tax(gross, account.currency, account.ledger)
        bank.post(BATCH, "INC", [
            bank.gl_line("D", "2100", gross, account.branch, account.currency), bank.account_line("C", account, gross),
            bank.account_line("D", account, tax), bank.gl_line("C", "2200", tax, account.branch, account.currency)])
        account.accrued = account.posted = ZERO
    return len(earning)


def monthly_fee(bank, run):
    charged = [a for a in transactional(bank, "ACTIVE") if D(bank.products[a.product]["monthlyFee"])]
    for account in charged:
        fee = min(D(bank.products[account.product]["monthlyFee"]), max(bank.available(account), ZERO))
        bank.post(BATCH, "FEE", [bank.account_line("D", account, fee), bank.gl_line("C", "4010", fee, account.branch, account.currency)])
    return len(charged)


def pl_close(bank, run):
    closed = 0
    books = sorted({(branch, currency) for (branch, _, currency), value in bank.gl.items() if value})
    for branch, currency in books:
        lines, net = [], ZERO
        for wanted in ("INCOME", "EXPENSE"):
            for gl, info in sorted(bank.gl_accounts.items()):
                balance = bank.gl.get((branch, gl, currency), ZERO)
                if info["class"] == wanted and balance:
                    lines.append(bank.gl_line("C" if balance > 0 else "D", gl, abs(balance), branch, currency))
                    net += balance
        closed += len(lines)
        if net:
            lines.append(bank.gl_line("D" if net > 0 else "C", "3020", abs(net), branch, currency))
        bank.post(BATCH, "YEC", lines)
    return closed


# ---- start of day ----------------------------------------------------------------------------------

def roll_date(bank, run):
    bank.today, bank.day_state = run.date, "OPENING"
    return 1


def td_maturity(bank, run):
    matured = [d for _, d in sorted(bank.deposits.items()) if d.status == "ACTIVE" and d.maturity <= bank.today]
    for deposit in matured:
        account, linked = bank.accounts[deposit.no], bank.accounts[deposit.linked]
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
    return len(matured)


def loan_due(bank, run):
    fallen_due = 0
    for number, loan in sorted(bank.loans.items()):
        for row in loan.instalments:
            if row.status == "SCHEDULED" and row.due <= bank.today:
                row.status, row.recognised = "DUE", bank.today
                bank.post(BATCH, "LNI", [bank.gl_line("D", "1210", row.interest, number[:3]), bank.gl_line("C", "4020", row.interest, number[:3])])
                fallen_due += 1
    return fallen_due


def open_day(bank, run):
    bank.day_state = "OPEN"
    return 1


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
