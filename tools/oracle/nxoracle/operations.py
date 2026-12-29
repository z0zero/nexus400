"""Operation checks and effects (SPEC section 5).

Each operation is a function (bank, command) that raises Rejected for the first failing check and otherwise
returns a Plan. A plan carries the amount used for authority and an apply() that performs the effect, so the
same function serves the first submission and the second run of the checks at approval.
"""
from datetime import date
from types import SimpleNamespace as Record

from . import batch
from .bank import CASH_CODES, HEAD_OFFICE, INTERBRANCH, TRANSACTIONAL, VAULT, Rejected, require
from .money import D, MAX_AMOUNT, PLAIN_DECIMAL, SCALE, ZERO, instalment_plan, plus_months, simple_interest, text, to_posting

OPERATIONS = {}
LIMITED_CHANNELS = ("WEB", "MOBILE", "ATM")
MAX_FX_RATE = D("999999999.999999")
SAME_DAY_CODES = (*CASH_CODES, "BIL", "QRP")


def operation(*codes):
    def register(function):
        OPERATIONS.update(dict.fromkeys(codes, function))
        return function
    return register


def plan(bank, command, apply, amount=None, currency="IDR", debited=None, unusual=False):
    """debited is the customer account named as the source; it decides the origin branch of bank-scoped makers.

    unusual is the outcome of the till difference rule.
    """
    if is_branch_scoped(bank, command):
        command.origin = command.user.branch
    else:
        command.origin = debited.branch if debited else HEAD_OFFICE
    return Record(apply=apply, amount=amount, currency=currency, unusual=unusual)


def done(reference=None, **result):
    return {"status": "POSTED" if reference else "COMPLETED", "reference": reference, "error": None, "result": result}


# ---- shared checks (section 4) ---------------------------------------------------------------------

def is_branch_scoped(bank, command):
    return bank.roles[command.user.role]["scope"] == "BRANCH"


def check_branch(bank, command, branch, field):
    require(not is_branch_scoped(bank, command) or branch == command.user.branch, "BRANCH_SCOPE", field)


def find(bank, number, field):
    require(number in bank.accounts, "ACCOUNT_NOT_FOUND", field)
    return bank.accounts[number]


def find_own(bank, command):
    """Account of an account service. The branch rule follows directly after the account is found."""
    account = find(bank, command.payload["accountNo"], "accountNo")
    check_branch(bank, command, account.branch, "accountNo")
    return account


def check_usable(account, blocked_by, field):
    require(account.kind in TRANSACTIONAL, "PRODUCT_NOT_ELIGIBLE", field)
    require(account.status != "CLOSED", "ACCOUNT_CLOSED", field)
    require(account.restriction not in (blocked_by, "ALL"), "ACCOUNT_RESTRICTED", field)


def check_debit(account, field):
    check_usable(account, "DEBIT", field)
    require(account.status != "INACTIVE", "ACCOUNT_INACTIVE", field)
    require(account.status != "DORMANT", "ACCOUNT_DORMANT", field)


def check_credit(account, field):
    check_usable(account, "CREDIT", field)
    require(account.status != "DORMANT", "ACCOUNT_DORMANT", field)


def check_currency(account, field, currency="IDR"):
    require(account.currency == currency, "CURRENCY_MISMATCH", field)


def check_scale(amount, field, currency="IDR"):
    require(amount == to_posting(amount, currency), "AMOUNT_SCALE", field)


def check_funds(bank, account, amount, field):
    require(bank.available(account) >= amount, "INSUFFICIENT_FUNDS", field)


def check_limits(bank, command, account, amount):
    rules = [r for r in bank.channel_limits if r["channel"] == command.channel and r["currency"] == account.currency]
    for code in (command.operation, "*"):
        rule = next((r for r in rules if r["operation"] == code), None)
        if rule:
            require(amount <= D(rule["perTransaction"]), "LIMIT_TXN_EXCEEDED", "amount")
            used = bank.usage[account.no, command.channel, bank.today]
            require(used + amount <= D(rule["daily"]), "LIMIT_DAILY_EXCEEDED", "amount")
            return
    require(command.channel not in LIMITED_CHANNELS, "LIMIT_TXN_EXCEEDED", "amount")


def check_vault(bank, lines, field):
    """No net credit above the vault cash, per branch and currency."""
    taken = {}
    for e in lines:
        if e.gl == VAULT:
            key = (e.branch, VAULT, e.currency)
            taken[key] = taken.get(key, ZERO) + (e.amount if e.side == "C" else -e.amount)
    require(all(amount <= max(bank.gl[key], ZERO) for key, amount in taken.items()), "VAULT_INSUFFICIENT_CASH", field)


def record_usage(bank, command, account, amount):
    bank.usage[account.no, command.channel, bank.today] += amount


def check_source(bank, command, amount, fee=ZERO, rail=None):
    """Debit checks, IDR, scale, rail range, limits and funds in the order used by payment operations."""
    source = find_payer(bank, command)
    check_currency(source, "fromAccountNo")
    check_scale(amount, "amount")
    if rail:
        require(D(rail["minAmount"]) <= amount <= D(rail["maxAmount"]), "RAIL_AMOUNT_RANGE", "amount")
    check_limits(bank, command, source, amount)
    check_funds(bank, source, amount + fee, "amount")
    return source


def find_payer(bank, command):
    source = find(bank, command.payload["fromAccountNo"], "fromAccountNo")
    check_debit(source, "fromAccountNo")
    return source


def check_pair(bank, source_no, target_no, target_field):
    """When the two accounts do not fit each other, the second one is to blame."""
    source, target = find(bank, source_no, "fromAccountNo"), find(bank, target_no, target_field)
    require(source is not target, "SAME_ACCOUNT", target_field)
    check_debit(source, "fromAccountNo")
    check_credit(target, target_field)
    return source, target


def swapped(lines):
    return [e._replace(side="C" if e.side == "D" else "D") for e in lines]


def fee_lines(bank, account, fee):
    return [bank.account_line("D", account, fee), bank.gl_line("C", "4010", fee, account.branch, account.currency)]


# ---- customers and accounts ------------------------------------------------------------------------

@operation("CIF_CREATE")
def cif_create(bank, command):
    p = command.payload
    require(p["branch"] == command.user.branch, "BRANCH_SCOPE", "branch")
    require(p["branch"] in bank.branches, "VALIDATION_FAILED", "branch")

    def apply():
        number = bank.next_cif(p["branch"])
        bank.customers[number] = Record(no=number, branch=p["branch"], name=p["name"], risk=p["riskRating"], status="ACTIVE")
        return done(cifNo=number)
    return plan(bank, command, apply)


@operation("CIF_UPDATE")
def cif_update(bank, command):
    p = command.payload
    require(p["cifNo"] in bank.customers, "CUSTOMER_NOT_FOUND", "cifNo")
    customer = bank.customers[p["cifNo"]]
    require(customer.branch == command.user.branch, "BRANCH_SCOPE", "cifNo")
    if p.get("status") == "INACTIVE":
        require(all(a.status == "CLOSED" for a in bank.accounts.values() if a.cif == customer.no), "CUSTOMER_HAS_ACCOUNTS", "status")

    def apply():
        customer.name, customer.risk = p.get("name", customer.name), p.get("riskRating", customer.risk)
        customer.status = p.get("status", customer.status)
        return done(cifNo=customer.no)
    return plan(bank, command, apply)


def check_customer(bank, number):
    require(number in bank.customers, "CUSTOMER_NOT_FOUND", "cifNo")
    require(bank.customers[number].status == "ACTIVE", "CUSTOMER_INACTIVE", "cifNo")


def check_product(bank, code, kinds, currency="IDR"):
    product = bank.products.get(code)
    require(product and product["kind"] in kinds and currency in product["currencies"], "PRODUCT_NOT_ELIGIBLE", "productCode")
    return product


@operation("ACCOUNT_OPEN")
def account_open(bank, command):
    p = command.payload
    check_customer(bank, p["cifNo"])
    require(p["branch"] == command.user.branch, "BRANCH_SCOPE", "branch")
    check_product(bank, p["productCode"], TRANSACTIONAL, p["currency"])

    def apply():
        number = bank.next_account(p["branch"], p["productCode"])
        bank.new_account(number, p["cifNo"], p["productCode"], p["currency"], bank.today)
        return done(accountNo=number)
    return plan(bank, command, apply)


def find_open_transactional(bank, command):
    account = find_own(bank, command)
    require(account.kind in TRANSACTIONAL, "PRODUCT_NOT_ELIGIBLE", "accountNo")
    require(account.status != "CLOSED", "ACCOUNT_CLOSED", "accountNo")
    return account


@operation("ACCOUNT_RESTRICT")
def account_restrict(bank, command):
    account = find_open_transactional(bank, command)

    def apply():
        account.restriction = command.payload["restriction"]
        return done()
    return plan(bank, command, apply)


@operation("ACCOUNT_REACTIVATE")
def account_reactivate(bank, command):
    account = find_open_transactional(bank, command)
    require(account.status in ("INACTIVE", "DORMANT"), "VALIDATION_FAILED", "accountNo")

    def apply():
        account.status, account.last_activity, account.reactivated = "ACTIVE", bank.today, bank.today
        return done()
    return plan(bank, command, apply)


@operation("ACCOUNT_CLOSE")
def account_close(bank, command):
    account = find_own(bank, command)
    check_usable(account, "DEBIT", "accountNo")
    obligations = (
        any(h.account == account.no and h.status == "ACTIVE" for h in bank.holds.values())
        or any(t.linked == account.no and t.status == "ACTIVE" for t in bank.deposits.values())
        or any(n.settlement == account.no and n.status == "ACTIVE" for n in bank.loans.values())
        or any(v.account == account.no and v.status == "ACTIVE" for v in bank.virtual_accounts.values())
        or any(o.status in ("SENT", "IN_DOUBT") and account.no in {e.account for e in bank.by_reference[o.reference].lines}
               for o in bank.orders.values()))
    require(not obligations, "BALANCE_NOT_ZERO", "accountNo")
    gross = account.posted
    tax = bank.interest_tax(gross, account.currency, account.ledger)
    total = account.ledger + gross - tax
    payout = None
    if command.payload.get("payoutAccountNo") is None:
        require(total == 0, "BALANCE_NOT_ZERO", "payoutAccountNo")
    else:
        payout = find(bank, command.payload["payoutAccountNo"], "payoutAccountNo")
        require(payout is not account, "SAME_ACCOUNT", "payoutAccountNo")
        check_credit(payout, "payoutAccountNo")
        check_currency(payout, "payoutAccountNo", account.currency)

    def apply():
        lines = [bank.gl_line("D", "2100", gross, account.branch, account.currency), bank.account_line("C", account, gross),
                 bank.account_line("D", account, tax), bank.gl_line("C", "2200", tax, account.branch, account.currency)]
        if payout:
            lines += [bank.account_line("D", account, total), bank.account_line("C", payout, total)]
        reference = bank.post(command, "CLS", lines)
        account.status, account.accrued, account.posted = "CLOSED", ZERO, ZERO
        return done(reference)
    return plan(bank, command, apply, total, account.currency, debited=account)


@operation("HOLD_PLACE")
def hold_place(bank, command):
    account, amount = find_own(bank, command), D(command.payload["amount"])
    check_usable(account, "DEBIT", "accountNo")
    check_scale(amount, "amount", account.currency)
    check_funds(bank, account, amount, "amount")

    def apply():
        number = bank.new_id("HD")
        bank.holds[number] = Record(id=number, account=account.no, amount=amount, status="ACTIVE")
        return done(holdId=number)
    return plan(bank, command, apply)


@operation("HOLD_RELEASE")
def hold_release(bank, command):
    hold = bank.holds.get(command.payload["holdId"])
    require(hold and hold.status == "ACTIVE", "HOLD_NOT_FOUND", "holdId")
    check_branch(bank, command, bank.accounts[hold.account].branch, "holdId")

    def apply():
        hold.status = "RELEASED"
        return done(holdId=hold.id)
    return plan(bank, command, apply)


# ---- virtual accounts ------------------------------------------------------------------------------

def find_virtual_account(bank, number):
    item = bank.virtual_accounts.get(number)
    require(item and item.status == "ACTIVE", "VA_NOT_FOUND", "vaNo")
    return item


@operation("VA_OPEN")
def va_open(bank, command):
    account = find_own(bank, command)
    check_credit(account, "accountNo")
    check_currency(account, "accountNo")

    def apply():
        number = bank.next_virtual_account(account.branch)
        bank.virtual_accounts[number] = Record(no=number, account=account.no, status="ACTIVE")
        return done(vaNo=number)
    return plan(bank, command, apply)


@operation("VA_CLOSE")
def va_close(bank, command):
    item = find_virtual_account(bank, command.payload["vaNo"])
    check_branch(bank, command, bank.accounts[item.account].branch, "vaNo")

    def apply():
        item.status = "CLOSED"
        return done(vaNo=item.no)
    return plan(bank, command, apply)


# ---- cash ------------------------------------------------------------------------------------------

def till_of_request(bank, command, user_id):
    """The till that was open when the command was submitted. A till opened later does not take its place at approval."""
    command.till = command.till or bank.open_till(user_id)
    require(command.till and command.till.status == "OPEN", "TILL_NOT_OPEN", named_teller(command))
    return command.till


def named_teller(command):
    """The user's own till is named by no field."""
    return "tellerId" if "tellerId" in command.payload else None


@operation("TILL_OPEN")
def till_open(bank, command):
    require(bank.open_till(command.user.id) is None, "TILL_ALREADY_OPEN")
    amount, branch = D(command.payload["amount"]), command.user.branch
    check_scale(amount, "amount")
    lines = [bank.gl_line("D", "1020", amount, branch), bank.gl_line("C", VAULT, amount, branch)]
    check_vault(bank, lines, "amount")

    def apply():
        bank.new_till(command.user.id, branch, amount)
        return done(bank.post(command, "TIL", lines))
    return plan(bank, command, apply, amount)


@operation("TILL_CLOSE")
def till_close(bank, command):
    owner = command.payload.get("tellerId", command.user.id)
    require(owner == command.user.id or "till:supervise" in bank.roles[command.user.role]["permissions"], "FORBIDDEN", "tellerId")
    till = till_of_request(bank, command, owner)
    check_branch(bank, command, till.branch, named_teller(command))
    counted = D(command.payload["countedAmount"])
    check_scale(counted, "countedAmount")
    expected = bank.expected_cash(till)
    difference = counted - expected
    earlier = sum(abs(t.difference) for t in bank.tills if t.user == owner and t.closed_on == bank.today)
    allowed = D(bank.till_difference_authority.get(command.user.role, ZERO))
    unusual = difference != 0 and (owner != command.user.id or earlier + abs(difference) > allowed)

    def apply():
        reference = bank.post(command, "TIC", [
            bank.gl_line("D", VAULT, counted, till.branch), bank.gl_line("D", "5030", max(-difference, ZERO), till.branch),
            bank.gl_line("C", "1020", expected, till.branch), bank.gl_line("C", "4040", max(difference, ZERO), till.branch)])
        till.status, till.closed_on, till.difference = "CLOSED", bank.today, difference
        result = done(reference, tillDifference=text(difference))
        if difference:
            result["result"]["exceptionId"] = bank.open_exception("CASH_DIFFERENCE", reference)
        return result
    return plan(bank, command, apply, abs(difference), unusual=unusual)


@operation("CASH_DEPOSIT", "CASH_WITHDRAWAL")
def cash(bank, command):
    deposit = command.operation == "CASH_DEPOSIT"
    till = till_of_request(bank, command, command.user.id)
    account, amount = find(bank, command.payload["accountNo"], "accountNo"), D(command.payload["amount"])
    (check_credit if deposit else check_debit)(account, "accountNo")
    check_currency(account, "accountNo")
    check_scale(amount, "amount")
    if not deposit:
        check_limits(bank, command, account, amount)
        check_funds(bank, account, amount, "amount")
        require(bank.expected_cash(till) >= amount, "TILL_INSUFFICIENT_CASH", "amount")

    def apply():
        teller_cash = bank.gl_line("D" if deposit else "C", "1020", amount, till.branch)
        if deposit:
            till.cash_in += amount
            return done(bank.post(command, "DEP", [teller_cash, bank.account_line("C", account, amount)], till=till))
        till.cash_out += amount
        record_usage(bank, command, account, amount)
        return done(bank.post(command, "WDL", [bank.account_line("D", account, amount), teller_cash], till=till))
    return plan(bank, command, apply, amount, debited=None if deposit else account)


@operation("ATM_WITHDRAWAL")
def atm_withdrawal(bank, command):
    amount, fee = D(command.payload["amount"]), bank.fee("ATM_WITHDRAWAL")
    account = find(bank, command.payload["accountNo"], "accountNo")
    check_debit(account, "accountNo")
    check_currency(account, "accountNo")
    check_scale(amount, "amount")
    check_limits(bank, command, account, amount)
    check_funds(bank, account, amount + fee, "amount")

    def apply():
        record_usage(bank, command, account, amount)
        lines = [bank.account_line("D", account, amount), bank.gl_line("C", "1030", amount)]
        return done(bank.post(command, "ATM", lines + fee_lines(bank, account, fee)))
    return plan(bank, command, apply, amount, debited=account)


# ---- transfers, reversal and payments --------------------------------------------------------------

@operation("TRANSFER_INTERNAL", "VA_PAYMENT")
def two_account_transfer(bank, command):
    p, amount = command.payload, D(command.payload["amount"])
    if command.operation == "VA_PAYMENT":
        code, target_no, target_field = "VAP", find_virtual_account(bank, p["vaNo"]).account, "vaNo"
    else:
        code, target_no, target_field = "TRF", p["toAccountNo"], "toAccountNo"
    source, target = check_pair(bank, p["fromAccountNo"], target_no, target_field)
    fee = bank.fee(command.operation, source.currency)
    check_currency(target, target_field, source.currency)
    check_scale(amount, "amount", source.currency)
    check_limits(bank, command, source, amount)
    check_funds(bank, source, amount + fee, "amount")

    def apply():
        record_usage(bank, command, source, amount)
        lines = [bank.account_line("D", source, amount), bank.account_line("C", target, amount)]
        return done(bank.post(command, code, lines + fee_lines(bank, source, fee)))
    return plan(bank, command, apply, amount, source.currency, debited=source)


@operation("REVERSAL")
def reversal(bank, command):
    """Every check names the journal, because it is all that the request holds."""
    original = bank.by_reference.get(command.payload["reference"])
    require(original, "JOURNAL_NOT_FOUND", "reference")
    require(bank.txn_codes[original.code]["reversible"], "NOT_REVERSIBLE", "reference")
    require(not bank.is_reversed(original.reference), "ALREADY_REVERSED", "reference")
    manual = original.code == "GLJ"
    require(manual == (command.user.role == "FINANCE"), "FORBIDDEN", "reference")
    check_branch(bank, command, original.origin, "reference")
    till = original.till
    require(original.code not in SAME_DAY_CODES or original.date == bank.today, "NOT_REVERSIBLE", "reference")
    require(original.code not in CASH_CODES or till and till.status == "OPEN", "NOT_REVERSIBLE", "reference")
    lines = swapped(original.lines)
    debits = {}
    for entry in lines:
        if entry.account:
            debits[entry.account] = debits.get(entry.account, ZERO) + (entry.amount if entry.side == "D" else -entry.amount)
    require(all(bank.accounts[number].status != "CLOSED" for number in debits), "ACCOUNT_CLOSED", "reference")
    to_debit = [(bank.accounts[number], amount) for number, amount in sorted(debits.items()) if amount > 0]
    for account, amount in to_debit:
        check_funds(bank, account, amount, "reference")
    cash_amount = next((e.amount for e in lines if e.gl == "1020"), ZERO)
    if original.code == "DEP":
        require(bank.expected_cash(till) >= cash_amount, "TILL_INSUFFICIENT_CASH", "reference")
    if manual:
        check_vault(bank, lines, "reference")
    currency = next(e.currency for e in original.lines if e.side == "D")
    total = sum(e.amount for e in original.lines if e.side == "D" and e.gl != INTERBRANCH and e.currency == currency)

    def apply():
        if original.code == "DEP":
            till.cash_out += cash_amount
        elif original.code == "WDL":
            till.cash_in += cash_amount
        return done(bank.post(command, "REV", lines, reversal_of=original.reference))
    return plan(bank, command, apply, None if manual else total, currency)


@operation("BILL_PAYMENT")
def bill_payment(bank, command):
    amount, fee = D(command.payload["amount"]), bank.fee("BILL_PAYMENT")
    require(command.payload["billerCode"] in bank.billers, "BILLER_NOT_FOUND", "billerCode")
    source = check_source(bank, command, amount, fee)

    def apply():
        record_usage(bank, command, source, amount)
        lines = [bank.account_line("D", source, amount), bank.gl_line("C", "2400", amount)]
        return done(bank.post(command, "BIL", lines + fee_lines(bank, source, fee)))
    return plan(bank, command, apply, amount, debited=source)


@operation("PAYROLL_BATCH")
def payroll_batch(bank, command):
    entries = [(e["accountNo"], D(e["amount"])) for e in command.payload["lines"]]
    require(1 <= len(entries) <= 500, "VALIDATION_FAILED", "lines")
    source = find_payer(bank, command)
    targets = []
    for index, (number, amount) in enumerate(entries):
        payee = f"lines[{index}].accountNo"
        target = find(bank, number, payee)
        require(target is not source, "SAME_ACCOUNT", payee)
        check_credit(target, payee)
        check_currency(target, payee, source.currency)
        check_scale(amount, f"lines[{index}].amount", source.currency)
        targets.append((target, amount))
    total = sum(amount for _, amount in entries)
    fee = bank.fee("PAYROLL_LINE", source.currency) * len(entries)
    check_funds(bank, source, total + fee, "fromAccountNo")

    def apply():
        lines = [bank.account_line("D", source, total)] + [bank.account_line("C", t, a) for t, a in targets]
        return done(bank.post(command, "PAY", lines + fee_lines(bank, source, fee)))
    return plan(bank, command, apply, total, source.currency, debited=source)


@operation("QRIS_PAYMENT")
def qris_payment(bank, command):
    amount = D(command.payload["amount"])
    require(command.payload["merchantId"] in bank.merchants, "MERCHANT_NOT_FOUND", "merchantId")
    source = check_source(bank, command, amount, rail=bank.rails["QRIS"])

    def apply():
        record_usage(bank, command, source, amount)
        return done(bank.post(command, "QRP", [bank.account_line("D", source, amount), bank.gl_line("C", "1140", amount)]))
    return plan(bank, command, apply, amount, debited=source)


# ---- rails and suspense ----------------------------------------------------------------------------

@operation("EXTERNAL_TRANSFER")
def external_transfer(bank, command):
    p, amount, rail = command.payload, D(command.payload["amount"]), bank.rails[command.payload["rail"]]
    fee = D(rail["fee"])
    source = check_source(bank, command, amount, fee, rail)

    def apply():
        record_usage(bank, command, source, amount)
        lines = [bank.account_line("D", source, amount), bank.gl_line("C", "2310", amount)]
        reference = bank.post(command, "EXO", lines + fee_lines(bank, source, fee))
        order = Record(id=bank.new_id("PO"), rail=p["rail"], amount=amount, reference=reference, maker=command.maker,
                       status="SENT", settlement=None)
        bank.orders[order.id] = order
        result = done(reference, orderId=order.id)
        if bank.fault == "AFTER_OUTGOING_COMMIT":
            pass  # the adapter is not called and the order stays SENT
        elif p["toAccountNo"].endswith("999"):
            settle_order(bank, command, order, "REJECTED")
        elif p["toAccountNo"].endswith("888"):
            order.status = "IN_DOUBT"
            result["result"]["exceptionId"] = bank.open_exception("RAIL_TIMEOUT", order.id)
        else:
            settle_order(bank, command, order, "SETTLED")
        result["result"]["orderStatus"] = order.status
        return result
    return plan(bank, command, apply, amount, debited=source)


def settle_order(bank, command, order, outcome):
    """Post EXS, or REV of the EXO. A settlement booked by mistake is reversed first."""
    if outcome == "SETTLED":
        settlement = bank.rails[order.rail]["settlementGl"]
        lines = [bank.gl_line("D", "2310", order.amount), bank.gl_line("C", settlement, order.amount)]
        reference = order.settlement = bank.post(command, "EXS", lines, continues=order.reference)
    else:
        for original in filter(None, (order.settlement, order.reference)):
            reference = bank.post(command, "REV", swapped(bank.by_reference[original].lines), reversal_of=original,
                                  continues=order.reference)
    order.status = outcome
    return reference


@operation("ORDER_RESOLVE")
def order_resolve(bank, command):
    order = bank.orders.get(command.payload["orderId"])
    require(order, "ORDER_NOT_FOUND", "orderId")
    require(order.maker != command.maker, "SELF_APPROVAL_FORBIDDEN", "orderId")
    rejected = command.payload["outcome"] == "REJECTED"
    open_items = [e for e in bank.exceptions.values() if e.source == order.id and e.status == "OPEN"]
    correctable = rejected and order.status == "SETTLED" and any(e.type == "RAIL_MISMATCH" for e in open_items)
    require(order.status in ("SENT", "IN_DOUBT") or correctable, "ORDER_NOT_IN_DOUBT", "orderId")
    if rejected:
        lines = bank.by_reference[order.reference].lines
        require(all(bank.accounts[e.account].status != "CLOSED" for e in lines if e.account), "ACCOUNT_CLOSED", "orderId")

    def apply():
        reference = settle_order(bank, command, order, command.payload["outcome"])
        for item in open_items:
            item.status = "RESOLVED"
        return done(reference, orderId=order.id, orderStatus=order.status)
    return plan(bank, command, apply)


@operation("INCOMING_CREDIT")
def incoming_credit(bank, command):
    p, amount, settlement = command.payload, D(command.payload["amount"]), bank.rails[command.payload["rail"]]["settlementGl"]
    check_scale(amount, "amount")
    account = bank.accounts.get(p["toAccountNo"])
    if account is None:
        reason = "ACCOUNT_NOT_FOUND"
    elif account.kind not in TRANSACTIONAL:
        reason = "PRODUCT_NOT_ELIGIBLE"
    elif account.currency != "IDR":
        reason = "CURRENCY_MISMATCH"
    else:
        reason = failure_of(check_credit, account, "toAccountNo")

    def apply():
        received = bank.gl_line("D", settlement, amount)
        if reason is None:
            return done(bank.post(command, "EXI", [received, bank.account_line("C", account, amount)]))
        reference = bank.post(command, "SUS", [received, bank.gl_line("C", "2300", amount)])
        number = bank.new_id("SU")
        bank.suspense[number] = Record(id=number, amount=amount, reason=reason, settlement=settlement, reference=reference, status="OPEN")
        return done(reference, suspenseId=number)
    return plan(bank, command, apply, amount)


def failure_of(check, *arguments):
    try:
        check(*arguments)
    except Rejected as failure:
        return str(failure)
    return None


@operation("SUSPENSE_RESOLVE")
def suspense_resolve(bank, command):
    p = command.payload
    item = bank.suspense.get(p["suspenseId"])
    require(item and item.status == "OPEN", "SUSPENSE_NOT_OPEN", "suspenseId")
    if p["action"] == "CREDIT_ACCOUNT":
        require(p.get("accountNo"), "VALIDATION_FAILED", "accountNo")
        account = find(bank, p["accountNo"], "accountNo")
        check_credit(account, "accountNo")
        check_currency(account, "accountNo")
        credit = bank.account_line("C", account, item.amount)
    else:
        credit = bank.gl_line("C", item.settlement, item.amount)

    def apply():
        item.status = "RESOLVED"
        return done(bank.post(command, "SUR", [bank.gl_line("D", "2300", item.amount), credit], continues=item.reference))
    return plan(bank, command, apply, item.amount if p["action"] == "CREDIT_ACCOUNT" else None)


# ---- term deposits ---------------------------------------------------------------------------------

@operation("TD_OPEN")
def td_open(bank, command):
    p, amount = command.payload, D(command.payload["amount"])
    source = find_payer(bank, command)
    product = check_product(bank, p["productCode"], ("TERM_DEPOSIT",))
    check_currency(source, "fromAccountNo")
    check_scale(amount, "amount")
    require(amount >= D(product["minPlacement"]), "AMOUNT_INVALID", "amount")
    check_funds(bank, source, amount, "amount")

    def apply():
        number = bank.next_account(source.branch, p["productCode"])
        account = bank.new_account(number, source.cif, p["productCode"], "IDR", bank.today)
        bank.deposits[number] = Record(no=number, linked=source.no, principal=amount, rate=D(product["rate"]), start=bank.today,
                                       maturity=plus_months(bank.today, product["termMonths"]), instruction=p["instruction"],
                                       status="ACTIVE")
        lines = [bank.account_line("D", source, amount), bank.account_line("C", account, amount)]
        return done(bank.post(command, "TDO", lines), accountNo=number)
    return plan(bank, command, apply, amount, debited=source)


def find_deposit(bank, command):
    account = find_own(bank, command)
    deposit = bank.deposits.get(account.no)
    require(deposit and deposit.status == "ACTIVE", "TD_NOT_ACTIVE", "accountNo")
    return account, deposit


@operation("TD_INSTRUCTION")
def td_instruction(bank, command):
    account, deposit = find_deposit(bank, command)

    def apply():
        deposit.instruction = command.payload["instruction"]
        return done(accountNo=account.no)
    return plan(bank, command, apply)


@operation("TD_BREAK")
def td_break(bank, command):
    account, deposit = find_deposit(bank, command)

    def apply():
        linked = bank.accounts[deposit.linked]
        reference = bank.post(command, "TDB", [
            bank.gl_line("D", "2100", account.posted, account.branch), bank.gl_line("C", "5020", account.posted, account.branch),
            bank.account_line("D", account, deposit.principal), bank.account_line("C", linked, deposit.principal)])
        deposit.status, account.status, account.accrued, account.posted = "BROKEN", "CLOSED", ZERO, ZERO
        return done(reference)
    return plan(bank, command, apply, debited=account)


# ---- loans (sections 5 and 7) ----------------------------------------------------------------------

@operation("LOAN_ORIGINATE")
def loan_originate(bank, command):
    p, principal = command.payload, D(command.payload["principal"])
    check_customer(bank, p["cifNo"])
    product = check_product(bank, p["productCode"], ("LOAN",))
    settlement = find(bank, p["settlementAccountNo"], "settlementAccountNo")
    require(settlement.cif == p["cifNo"], "PRODUCT_NOT_ELIGIBLE", "settlementAccountNo")
    check_credit(settlement, "settlementAccountNo")
    require(settlement.restriction != "DEBIT", "ACCOUNT_RESTRICTED", "settlementAccountNo")
    check_currency(settlement, "settlementAccountNo")
    check_scale(principal, "principal")
    require(D(product["minPrincipal"]) <= principal <= D(product["maxPrincipal"]), "LOAN_TERMS_INVALID", "principal")
    require(product["minTermMonths"] <= p["termMonths"] <= product["maxTermMonths"], "LOAN_TERMS_INVALID", "termMonths")
    check_branch(bank, command, settlement.branch, "settlementAccountNo")

    def apply():
        number = bank.next_account(settlement.branch, p["productCode"])
        account = bank.new_account(number, p["cifNo"], p["productCode"], "IDR", bank.today)
        payment, rows = instalment_plan(principal, product["rate"], p["termMonths"], bank.today)
        bank.loans[number] = Record(
            no=number, settlement=settlement.no, rate=D(product["rate"]), penalty_rate=D(product["penaltyRate"]),
            start=bank.today, payment=payment, status="ACTIVE",
            instalments=[Record(number=n, due=due, principal=part, interest=interest, status="SCHEDULED", recognised=None)
                         for n, due, part, interest in rows])
        fee = to_posting(principal * D(product["provisionFeeRate"]) / 100)
        lines = [bank.account_line("D", account, principal), bank.account_line("C", settlement, principal)]
        return done(bank.post(command, "LND", lines + fee_lines(bank, settlement, fee)), accountNo=number)
    return plan(bank, command, apply, principal, debited=settlement)


def find_loan(bank, number):
    account = find(bank, number, "loanAccountNo")
    loan = bank.loans.get(number)
    require(loan and loan.status == "ACTIVE", "LOAN_NOT_ACTIVE", "loanAccountNo")
    return account, loan


def penalty_of(bank, loan, row):
    days = (bank.today - row.recognised).days
    return to_posting(simple_interest(row.principal + row.interest, loan.penalty_rate, days))


def instalment_total(bank, loan, row):
    return row.principal + row.interest + penalty_of(bank, loan, row)


def close_if_settled(bank, loan):
    if all(r.status in ("PAID", "CANCELLED") for r in loan.instalments):
        loan.status = "PAID_OFF"
        bank.accounts[loan.no].status = "CLOSED"


def collect_instalment(bank, context, loan, row, source):
    """Post LNR for one due instalment. Shared by LOAN_REPAY and the end of day collection."""
    account, penalty = bank.accounts[loan.no], penalty_of(bank, loan, row)
    reference = bank.post(context, "LNR", [
        bank.account_line("D", source, instalment_total(bank, loan, row)),
        bank.gl_line("C", "1210", row.interest, account.branch), bank.account_line("C", account, row.principal),
        bank.gl_line("C", "4030", penalty, account.branch)])
    row.status = "PAID"
    close_if_settled(bank, loan)
    return reference


@operation("LOAN_REPAY")
def loan_repay(bank, command):
    _, loan = find_loan(bank, command.payload["loanAccountNo"])
    row = next((r for r in loan.instalments if r.status == "DUE"), None)
    require(row, "NO_INSTALMENT_DUE", "loanAccountNo")
    source = find_payer(bank, command)
    check_currency(source, "fromAccountNo")
    total = instalment_total(bank, loan, row)
    check_funds(bank, source, total, "fromAccountNo")
    return plan(bank, command, lambda: done(collect_instalment(bank, command, loan, row, source)), total, debited=source)


@operation("LOAN_PAYOFF")
def loan_payoff(bank, command):
    account, loan = find_loan(bank, command.payload["loanAccountNo"])
    source = find_payer(bank, command)
    check_currency(source, "fromAccountNo")
    due = [r for r in loan.instalments if r.status == "DUE"]
    scheduled = [r for r in loan.instalments if r.status == "SCHEDULED"]
    since = max([r.due for r in loan.instalments if r.status in ("DUE", "PAID")], default=loan.start)
    interest_due = sum((r.interest for r in due), ZERO)
    penalty = sum((penalty_of(bank, loan, r) for r in due), ZERO)
    accrued = to_posting(simple_interest(sum((r.principal for r in scheduled), ZERO), loan.rate, max((bank.today - since).days, 0)))
    total = account.ledger + interest_due + accrued + penalty
    check_funds(bank, source, total, "fromAccountNo")

    def apply():
        branch = account.branch
        reference = bank.post(command, "LNO", [
            bank.account_line("D", source, total), bank.account_line("C", account, account.ledger),
            bank.gl_line("C", "1210", interest_due, branch), bank.gl_line("C", "4020", accrued, branch),
            bank.gl_line("C", "4030", penalty, branch)])
        for row in loan.instalments:
            row.status = {"DUE": "PAID", "SCHEDULED": "CANCELLED"}.get(row.status, row.status)
        close_if_settled(bank, loan)
        return done(reference)
    return plan(bank, command, apply, total, debited=source)


# ---- foreign exchange, GL and control operations ---------------------------------------------------

@operation("FX_DEAL")
def fx_deal(bank, command):
    p, foreign = command.payload, D(command.payload["foreignAmount"])
    source, target = check_pair(bank, p["fromAccountNo"], p["toAccountNo"], "toAccountNo")
    require((source.currency == "IDR") != (target.currency == "IDR"), "FX_PAIR_UNSUPPORTED", "toAccountNo")
    selling = target.currency == "IDR"
    currency = source.currency if selling else target.currency
    check_scale(foreign, "foreignAmount", currency)
    latest = max((day for code, day in bank.fx_rates if code == currency and day <= bank.today), default=None)
    require(latest and (bank.today - latest).days <= bank.parameter("fx.rate.maxAgeDays"), "FX_RATE_UNAVAILABLE")
    buy_rate, sell_rate = bank.fx_rates[currency, latest]
    rate = buy_rate if selling else sell_rate
    idr = to_posting(foreign * rate)
    check_funds(bank, source, foreign if selling else idr, "foreignAmount")

    def apply():
        if selling:
            lines = [bank.account_line("D", source, foreign), bank.gl_line("C", "1300", foreign, currency=currency),
                     bank.gl_line("D", "1310", idr), bank.account_line("C", target, idr)]
        else:
            lines = [bank.account_line("D", source, idr), bank.gl_line("C", "1310", idr),
                     bank.gl_line("D", "1300", foreign, currency=currency), bank.account_line("C", target, foreign)]
        return done(bank.post(command, "FXD", lines), rate=text(rate, 6), idrAmount=text(idr))
    return plan(bank, command, apply, idr, debited=source)


def is_rate(value):
    """Plain decimal with at most 6 decimals, as written."""
    return PLAIN_DECIMAL.fullmatch(value) and len(value.partition(".")[2]) <= 6


@operation("FX_RATE_SET")
def fx_rate_set(bank, command):
    p, day = command.payload, date.fromisoformat(command.payload["rateDate"])
    require(p["currency"] in SCALE and p["currency"] != "IDR", "VALIDATION_FAILED", "currency")
    require(day <= bank.today, "VALIDATION_FAILED", "rateDate")
    for name in ("buy", "mid", "sell"):
        require(is_rate(p[name]) and ZERO < D(p[name]) <= MAX_FX_RATE, "VALIDATION_FAILED", name)
    buy, mid, sell = D(p["buy"]), D(p["mid"]), D(p["sell"])
    require(buy <= mid <= sell, "VALIDATION_FAILED", "mid")

    def apply():
        bank.fx_rates[p["currency"], day] = (buy, sell)
        return done()
    return plan(bank, command, apply)


@operation("GL_JOURNAL")
def gl_journal(bank, command):
    entries = command.payload["lines"]
    require(len(entries) >= 2, "VALIDATION_FAILED", "lines")
    totals = {}
    for index, e in enumerate(entries):
        require(e["branch"] in bank.branches, "VALIDATION_FAILED", f"lines[{index}].branch")
        require(e["currency"] in SCALE, "VALIDATION_FAILED", f"lines[{index}].currency")
    for index, e in enumerate(entries):
        require(bank.gl_accounts.get(e["gl"], {}).get("manual"), "GL_ACCOUNT_INVALID", f"lines[{index}].gl")
        totals[e["currency"]] = totals.get(e["currency"], ZERO) + D(e["amount"]) * (1 if e["drCr"] == "D" else -1)
    require(not any(totals.values()), "UNBALANCED_JOURNAL", "lines")
    for index, e in enumerate(entries):
        check_scale(D(e["amount"]), f"lines[{index}].amount", e["currency"])
    lines = [bank.gl_line(e["drCr"], e["gl"], e["amount"], e["branch"], e["currency"]) for e in entries]
    check_vault(bank, lines, "lines")

    def apply():
        return done(bank.post(command, "GLJ", lines))
    return plan(bank, command, apply)


@operation("BATCH_RUN")
def batch_run(bank, command):
    return plan(bank, command, batch.prepare(bank, command))


@operation("RECONCILE")
def reconcile(bank, command):
    def apply():
        checks = [{"check": c, "result": r, "difference": text(d)} for c, r, d in bank.reconcile()]
        return done(checks=checks)
    return plan(bank, command, apply)


@operation("EXCEPTION_RESOLVE")
def exception_resolve(bank, command):
    item = bank.exceptions.get(command.payload["exceptionId"])
    require(item and item.status == "OPEN", "EXCEPTION_NOT_OPEN", "exceptionId")

    def apply():
        item.status = "RESOLVED"
        return done()
    return plan(bank, command, apply)


@operation("RISK_DISPOSITION")
def risk_disposition(bank, command):
    flag = bank.risk_flags.get(command.payload["flagId"])
    require(flag and flag.status == "OPEN", "RISK_FLAG_NOT_OPEN", "flagId")

    def apply():
        flag.status = command.payload["disposition"]
        return done()
    return plan(bank, command, apply)


@operation("PARAMETER_UPDATE")
def parameter_update(bank, command):
    key, value = command.payload["key"], command.payload["value"]
    require(key in bank.parameters, "VALIDATION_FAILED", "key")
    require(PLAIN_DECIMAL.fullmatch(value), "VALIDATION_FAILED", "value")
    number, rule = D(value), bank.parameter_rules[key]
    if rule["type"] == "RATE":
        require(is_rate(value) and number <= 100, "VALIDATION_FAILED", "value")
    elif rule["type"] == "INTEGER":
        require("." not in value and len(value) <= 9 and rule["min"] <= number <= rule["max"], "VALIDATION_FAILED", "value")
    else:
        require(number <= MAX_AMOUNT and number == to_posting(number), "VALIDATION_FAILED", "value")

    def apply():
        bank.parameters[key] = value
        return done()
    return plan(bank, command, apply)
