"""In-memory bank: seeded state, journal posting, reconciliation and risk rules."""
import json
from collections import defaultdict, namedtuple
from datetime import date
from types import SimpleNamespace as Record

from . import CONTRACTS
from .money import D, ZERO, BusinessCalendar, catalog, half_up, to_posting

Line = namedtuple("Line", "branch gl account currency side amount")
HEAD_OFFICE = "000"
INTERBRANCH = "1900"
TRANSACTIONAL = ("SAVINGS", "GIRO")
CASH_CODES = ("DEP", "WDL")
VAULT = "1010"
NARRATIVE_FIELDS = {
    "CASH_DEPOSIT": "narrative", "CASH_WITHDRAWAL": "narrative", "TRANSFER_INTERNAL": "narrative", "GL_JOURNAL": "narrative",
    "REVERSAL": "reason", "ACCOUNT_CLOSE": "reason", "TD_BREAK": "reason", "PAYROLL_BATCH": "batchName",
    "ATM_WITHDRAWAL": "terminalId", "BILL_PAYMENT": "billReference", "VA_PAYMENT": "vaNo", "QRIS_PAYMENT": "merchantId",
    "EXTERNAL_TRANSFER": "beneficiaryName", "INCOMING_CREDIT": "senderName"}


class Rejected(Exception):
    """A failed check: the error symbol and the request field to correct, or None when no single field is to blame."""

    def __init__(self, symbol, field=None):
        super().__init__(symbol)
        self.field = field


def require(condition, symbol, field=None):
    if not condition:
        raise Rejected(symbol, field)


def narrative_of(context):
    """The one text of the request that a journal repeats. A batch and every other operation have none."""
    field = NARRATIVE_FIELDS.get(getattr(context, "operation", None))
    return context.payload.get(field) if field else None


def compact_json(value):
    """One line of JSON with sorted keys, as used by the seal and the payload digest."""
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False)


class Bank:
    def __init__(self, overrides=None):
        self._load_catalog()
        self._load_seed(json.loads((CONTRACTS / "fixtures" / "seed-core.json").read_text(encoding="utf-8")))
        self._apply_overrides(overrides or {})
        self.seed_journals = len(self.journals)

    # ---- loading -------------------------------------------------------------------------------

    def _load_catalog(self):
        self.calendar = BusinessCalendar()
        self.branches = {b["code"] for b in catalog("branches")["branches"]}
        self.channels = {c["code"] for c in catalog("channels")["channels"]}
        self.gl_accounts = {g["code"]: g for g in catalog("gl-accounts")["accounts"]}
        self.products = {p["code"]: p for p in catalog("products")["products"]}
        self.txn_codes = {t["code"]: t for t in catalog("txn-codes")["txnCodes"]}
        self.roles = {r["code"]: r for r in catalog("roles")["roles"]}
        operations = catalog("operations")
        self.operations = {o["code"]: o for o in operations["operations"]}
        self.approver_roles = operations["approverRoles"]
        limits = catalog("limits")
        self.authority = limits["roleAuthority"]
        self.till_difference_authority = limits["tillDifferenceAuthority"]
        self.channel_limits = limits["channelLimits"]
        self.rails = {r["rail"]: r for r in limits["rails"]}
        self.fees = {(f["code"], f["currency"]): D(f["amount"]) for f in limits["fees"]}
        self.parameter_rules = {p["key"]: p for p in catalog("parameters")["parameters"]}
        self.parameters = {key: rule["value"] for key, rule in self.parameter_rules.items()}

    def _load_seed(self, seed):
        day = date.fromisoformat
        self.today, self.day_state = day(seed["businessDate"]), seed["dayState"]
        self.users = {u["userId"]: Record(id=u["userId"], role=u["role"], branch=u["branch"]) for u in seed["users"]}
        self.customers = {c["cifNo"]: Record(no=c["cifNo"], branch=c["branch"], name=c["name"], risk=c["riskRating"],
                                             status=c["status"]) for c in seed["customers"]}
        self.accounts = {}
        for a in seed["accounts"]:
            account = self.new_account(a["accountNo"], a["cifNo"], a["productCode"], a["currency"], day(a["openedOn"]))
            account.status, account.restriction = a["status"], a["restriction"]
            account.accrued, account.posted = D(a["accruedInterest"]), D(a["accruedPosted"])
            account.last_activity = day(a["lastCustomerTxnOn"])
        self.deposits = {t["accountNo"]: Record(
            no=t["accountNo"], linked=t["linkedAccountNo"], principal=D(t["principal"]), rate=D(t["rate"]),
            start=day(t["startDate"]), maturity=day(t["maturityDate"]), instruction=t["instruction"],
            status=t["status"]) for t in seed["termDeposits"]}
        self.loans = {}
        for item in seed["loans"]:
            rows = [Record(number=r["number"], due=day(r["dueDate"]), principal=D(r["principal"]),
                           interest=D(r["interest"]), status=r["status"], recognised=None) for r in item["instalments"]]
            self.loans[item["accountNo"]] = Record(
                no=item["accountNo"], settlement=item["settlementAccountNo"], rate=D(item["rate"]),
                penalty_rate=D(item["penaltyRate"]), start=day(item["startDate"]), payment=D(item["payment"]),
                status=item["status"], instalments=rows)
        self.tills = []
        for t in seed["tills"]:
            till = self.new_till(t["userId"], t["branch"], D(t["opening"]))
            till.cash_in, till.cash_out, till.status = D(t["cashIn"]), D(t["cashOut"]), t["status"]
        self.virtual_accounts = {v["vaNo"]: Record(no=v["vaNo"], account=v["accountNo"], status=v["status"]) for v in seed["virtualAccounts"]}
        self.billers = {b["billerCode"] for b in seed["billers"]}
        self.merchants = {m["merchantId"] for m in seed["merchants"]}
        self.fx_rates = {(r["currency"], day(r["rateDate"])): (D(r["buy"]), D(r["sell"])) for r in seed["fxRates"]}
        self.gl = defaultdict(lambda: ZERO)
        self.journals, self.by_reference = [], {}
        for j in seed["journals"]:
            lines = [Line(e["branch"], e["gl"], e["accountNo"], e["currency"], e["drCr"], D(e["amount"])) for e in j["lines"]]
            self._store(Record(reference=j["reference"], code=j["txnCode"], date=day(j["businessDate"]),
                               origin=j["originBranch"], maker=j["maker"], checker=j["checker"], channel=j["channel"],
                               reversal_of=None, till=None, lines=lines, narrative=j["narrative"]))
        for a in seed["accounts"]:
            assert self.accounts[a["accountNo"]].ledger == D(a["ledgerBalance"]), a["accountNo"]
        self.next_reference = seed["nextReferenceNumber"]
        self.sequences = defaultdict(int)
        self.holds, self.approvals, self.orders, self.suspense, self.exceptions, self.risk_flags = {}, {}, {}, {}, {}, {}
        self.batch_runs, self.gl_snapshots, self.audit, self.audit_seals = {}, {}, [], []
        self.sealed_records, self.fault = 0, None
        self.idempotency, self.usage = {}, defaultdict(lambda: ZERO)

    def _apply_overrides(self, overrides):
        """businessDate moves only the open business day. Seeded dates, balances and rates stay as loaded."""
        if "businessDate" in overrides:
            self.today = date.fromisoformat(overrides["businessDate"])
            assert self.calendar.is_business_day(self.today), "override must be a business day"
            assert all(self.today >= deposit.start for deposit in self.deposits.values()), "override must not precede a seeded deposit"

    # ---- identifiers and lookups ---------------------------------------------------------------

    def new_id(self, prefix):
        self.sequences[prefix] += 1
        return f"{prefix}{self.sequences[prefix]}"

    @staticmethod
    def _next_number(existing, prefix, digits):
        """Highest number with the prefix plus one. Closed items count, so no number is used twice."""
        used = max((int(number[len(prefix):]) for number in existing if number.startswith(prefix)), default=0)
        return f"{prefix}{used + 1:0{digits}d}"

    def next_cif(self, branch):
        return self._next_number(self.customers, branch, 7)

    def next_account(self, branch, product):
        return self._next_number(self.accounts, branch + self.products[product]["class"], 6)

    def next_virtual_account(self, branch):
        return self._next_number(self.virtual_accounts, "88" + branch, 9)

    def new_account(self, number, cif, product, currency, opened):
        info = self.products[product]
        account = Record(no=number, cif=cif, branch=number[:3], product=product, kind=info["kind"], gl=info["controlGl"],
                         currency=currency, status="ACTIVE", restriction="NONE", ledger=ZERO, accrued=ZERO, posted=ZERO,
                         opened=opened, last_activity=opened, reactivated=None)
        self.accounts[number] = account
        return account

    def available(self, account):
        if account.kind not in TRANSACTIONAL:
            return ZERO
        holds = sum((h.amount for h in self.holds.values() if h.account == account.no and h.status == "ACTIVE"), ZERO)
        return account.ledger - holds - D(self.products[account.product]["minBalance"])

    def new_till(self, user_id, branch, opening):
        till = Record(user=user_id, branch=branch, opening=opening, cash_in=ZERO, cash_out=ZERO, status="OPEN", closed_on=None,
                      difference=ZERO)
        self.tills.append(till)
        return till

    def open_till(self, user_id):
        return next((t for t in self.tills if t.user == user_id and t.status == "OPEN"), None)

    @staticmethod
    def expected_cash(till):
        return till.opening + till.cash_in - till.cash_out

    def fee(self, code, currency="IDR"):
        return self.fees.get((code, currency), ZERO)

    def parameter(self, key):
        return D(self.parameters[key])

    def open_exception(self, kind, source=None):
        number = self.new_id("EX")
        self.exceptions[number] = Record(id=number, type=kind, date=self.today, source=source, status="OPEN")
        return number

    def interest_tax(self, gross, currency, base):
        """Tax on deposit interest. base is the balance or principal that decides the exemption."""
        if currency == "IDR" and base <= self.parameter("tax.interest.exemptUpTo"):
            return ZERO
        return to_posting(gross * self.parameter("tax.interest.ratePercent") / 100, currency)

    # ---- journal posting (section 3) -----------------------------------------------------------

    def account_line(self, side, account, amount):
        return Line(account.branch, account.gl, account.no, account.currency, side, D(amount))

    def gl_line(self, side, gl, amount, branch=HEAD_OFFICE, currency="IDR"):
        branch = HEAD_OFFICE if self.gl_accounts[gl]["centralised"] else branch
        return Line(branch, gl, None, currency, side, D(amount))

    def post(self, context, code, lines, reversal_of=None, till=None, continues=None):
        """Complete the lines, persist the journal and return its reference, or None when nothing remains.

        continues is an earlier journal of the same payment, whose narrative this one repeats.
        """
        lines = [entry for entry in lines if entry.amount != 0]
        if not lines:
            return None
        self._require_balance(lines, by_branch=False)
        if reversal_of is None:
            lines += self._interbranch_lines(lines)
        reference = f"NX{self.next_reference}"
        self.next_reference += 1
        journal = Record(reference=reference, code=code, date=self.today, origin=context.origin, maker=context.maker,
                         checker=context.checker, channel=context.channel, reversal_of=reversal_of, till=till, lines=lines,
                         narrative=self.by_reference[continues].narrative if continues else narrative_of(context))
        self._store(journal)
        if self.txn_codes[code]["customerInitiated"]:
            for entry in lines:
                if entry.account:
                    self.accounts[entry.account].last_activity = self.today
            self._raise_risk_flags(journal)
        return reference

    @staticmethod
    def _interbranch_lines(lines):
        net = defaultdict(lambda: ZERO)
        for entry in lines:
            net[entry.branch, entry.currency] += entry.amount if entry.side == "D" else -entry.amount
        return [Line(branch, INTERBRANCH, None, currency, "C" if value > 0 else "D", abs(value))
                for (branch, currency), value in sorted(net.items()) if value]

    @staticmethod
    def _require_balance(lines, by_branch):
        """Per currency before the 1900 lines are added, because those lines would hide a one-sided entry. Then per branch."""
        net = defaultdict(lambda: ZERO)
        for entry in lines:
            net[entry.branch if by_branch else None, entry.currency] += entry.amount if entry.side == "D" else -entry.amount
        require(not any(net.values()), "UNBALANCED_JOURNAL")

    def _store(self, journal):
        self._require_balance(journal.lines, by_branch=True)
        for entry in journal.lines:
            assert entry.amount > 0 and entry.amount == to_posting(entry.amount, entry.currency), entry
            signed = entry.amount if entry.side == "D" else -entry.amount
            self.gl[entry.branch, entry.gl, entry.currency] += signed
            if entry.account:
                account = self.accounts[entry.account]
                assert (account.branch, account.gl, account.currency) == (entry.branch, entry.gl, entry.currency)
                account.ledger += signed if account.kind == "LOAN" else -signed
        self.journals.append(journal)
        self.by_reference[journal.reference] = journal

    def is_reversed(self, reference):
        return any(j.reversal_of == reference for j in self.journals)

    # ---- risk rules (section 10) ---------------------------------------------------------------

    def _raise_risk_flags(self, journal):
        todays = [j for j in self.journals if j.date == self.today and self.txn_codes[j.code]["customerInitiated"]]
        met = {}
        if journal.code in CASH_CODES:
            threshold = self.parameter("risk.largeCash.idr")
            customer, amount = self._cash(journal)
            totals = [a for c, a in (self._cash(j) for j in todays if j.code == journal.code) if c == customer]
            if amount >= threshold:
                met["R01_LARGE_CASH"] = amount
            elif sum(totals) >= threshold and max(totals) < threshold:
                met["R02_STRUCTURING"] = sum(totals)
        for number, amount in self._debits(journal).items():
            account = self.accounts[number]
            idr = amount if account.currency == "IDR" else ZERO
            if sum(number in self._debits(j) for j in todays) >= self.parameter("risk.velocity.count"):
                met["R03_VELOCITY"] = amount
            if account.reactivated == self.today and idr >= self.parameter("risk.reactivated.idr"):
                met["R04_REACTIVATED"] = amount
            if self.customers[account.cif].risk == "HIGH" and idr >= self.parameter("risk.highRiskCif.idr"):
                met["R05_HIGH_RISK_CIF"] = amount
        for rule, amount in sorted(met.items()):
            number = self.new_id("RF")
            self.risk_flags[number] = Record(id=number, rule=rule, reference=journal.reference, amount=amount, status="OPEN")

    def _cash(self, journal):
        entry = next(e for e in journal.lines if e.account)
        return self.accounts[entry.account].cif, entry.amount

    def _debits(self, journal):
        """Debit total per savings or giro account of one journal."""
        totals = defaultdict(lambda: ZERO)
        for entry in journal.lines:
            if entry.account and entry.side == "D" and self.accounts[entry.account].kind in TRANSACTIONAL:
                totals[entry.account] += entry.amount
        return totals

    # ---- reconciliation (section 9) ------------------------------------------------------------

    def reconcile(self):
        """Run every check, open one exception per failing check and business date, return [(check, result, difference)]."""
        branch_net, interbranch = (defaultdict(lambda: ZERO) for _ in range(2))
        for journal in self.journals:
            for e in journal.lines:
                signed = e.amount if e.side == "D" else -e.amount
                branch_net[e.branch, e.currency] += signed
                if e.gl == INTERBRANCH:
                    interbranch[e.currency] += signed
        subledger, tills, payable = (defaultdict(lambda: ZERO) for _ in range(3))
        for a in self.accounts.values():
            subledger[a.branch, a.gl, a.currency] += a.ledger if a.kind == "LOAN" else -a.ledger
            payable[a.branch, a.currency] -= a.posted
        for t in self.tills:
            if t.status == "OPEN":
                tills[t.branch, "IDR"] += self.expected_cash(t)
        receivable = defaultdict(lambda: ZERO)
        for loan in self.loans.values():
            receivable[loan.no[:3], "IDR"] += sum((r.interest for r in loan.instalments if r.status == "DUE"), ZERO)
        clearing = {(HEAD_OFFICE, "IDR"): -sum((o.amount for o in self.orders.values() if o.status in ("SENT", "IN_DOUBT")), ZERO)}
        suspense = {(HEAD_OFFICE, "IDR"): -sum((s.amount for s in self.suspense.values() if s.status == "OPEN"), ZERO)}
        control = {code for code, info in self.gl_accounts.items() if info.get("control")}
        differences = {
            "TRIAL_BALANCE": self._difference(branch_net, {}),
            "INTERBRANCH": self._difference(interbranch, {}),
            "SUBLEDGER": self._difference(subledger, {k: v for k, v in self.gl.items() if k[1] in control}),
            "TILL": self._difference(tills, self._gl_view("1020")),
            "INTEREST_PAYABLE": self._difference(payable, self._gl_view("2100")),
            "LOAN_INTEREST": self._difference(receivable, self._gl_view("1210")),
            "CLEARING": self._difference(clearing, self._gl_view("2310")),
            "SUSPENSE": self._difference(suspense, self._gl_view("2300")),
        }
        for check, difference in differences.items():
            known = any(e.type == check and e.date == self.today for e in self.exceptions.values())
            if difference and not known:
                self.open_exception(check)
        return [(check, "FAIL" if value else "PASS", half_up(value, 2)) for check, value in differences.items()]

    def _gl_view(self, gl):
        return {(branch, currency): value for (branch, code, currency), value in self.gl.items() if code == gl}

    @staticmethod
    def _difference(left, right):
        return sum((abs(left.get(k, ZERO) - right.get(k, ZERO)) for k in {*left, *right}), ZERO)
