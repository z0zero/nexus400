"""Makers, checkers and approvals (SPEC section 4)."""
import json

from .files import Cursor
from .rules import HEAD_OFFICE, money
from .state import ACTIVE

SERVICE_USER = "SVCCHNL"
STAFF_CHANNELS = ("TELLER", "5250")
FIELDS = ("approval_id", "operation", "channel", "origin_branch", "maker", "checker", "status", "policy_reason", "approver_roles",
          "barred_checker", "amount", "currency", "payload", "summary", "request_key", "correlation_id", "till_id", "business_date",
          "requested_at", "decided_at", "decision_reason", "reference")
# Operations whose approval has an effect but no journal.
SILENT = ("ACCOUNT_REACTIVATE", "ACCOUNT_RESTRICT", "HOLD_RELEASE", "FX_RATE_SET")


class People:
    def __init__(self, state, rules, findings, data):
        self.state, self.rules, self.findings = state, rules, findings
        self.stream = Cursor(dict(zip(FIELDS, row)) for row in data.rows("approval"))
        self.holds = {row["hold_id"]: row for row in data.records("account_hold")}
        self.placements = Cursor(iter(sorted(self.holds.values(), key=lambda row: row["placed_at"])))
        self.expired, self.rate_requests = {}, set()

    def add(self, text):
        self.findings.add("MAKER_CHECKER", text)

    # ---- events between the journals ----------------------------------------------------------

    def until(self, moment, reference=None):
        """Plays holds and approvals up to a time. Returns the approval that belongs to the journal with this reference."""
        while (hold := self.placements.peek()) and hold["placed_at"] <= moment:
            self._place_hold(self.placements.take())
        while approval := self.stream.peek():
            if approval["reference"]:
                if approval["reference"] == reference:
                    return self._checked(self.stream.take())
                if reference and int(approval["reference"][2:]) < int(reference[2:]):
                    self.add(f"{approval['approval_id']} names {approval['reference']}, which has no such approval")
                    self.stream.take()
                    continue
                return None
            if (approval["decided_at"] if approval["status"] == "APPROVED" else approval["requested_at"]) > moment:
                return None
            self._play(self._checked(self.stream.take()))
        return None

    def _place_hold(self, hold):
        account, amount = self.state.accounts[hold["account_no"]], money(hold["amount"])
        user = self.rules.users.get(hold["placed_by"])
        if not user or not self.rules.may(user["userId"], "HOLD_PLACE") or user["branch"] != account.branch:
            self.add(f"{hold['hold_id']}: {hold['placed_by']} may not place it")
        if account.available < amount or not amount:
            self.findings.add("ACCOUNT_USE", f"{hold['hold_id']} holds more than is available on {account.number}")
        account.held += amount
        if (hold["status"] == "RELEASED") != bool(hold["released_at"]):
            self.findings.add("CLOSING_STATE", f"{hold['hold_id']}: status and release differ")

    def _play(self, approval):
        status, name = approval["status"], approval["approval_id"]
        self.state.approvals[status] = self.state.approvals.get(status, 0) + 1
        if status == "EXPIRED":
            self.expired[approval["business_date"]] = self.expired.get(approval["business_date"], 0) + 1
        elif status == "PENDING" and approval["business_date"] != self.state.last_day:
            self.add(f"{name} is still pending after the end of {approval['business_date']}")
        elif status == "APPROVED":
            if approval["operation"] in SILENT:
                try:
                    getattr(self, f"_{approval['operation'].lower()}")(approval, json.loads(approval["payload"]))
                except (KeyError, ValueError, TypeError) as problem:
                    self.add(f"{name}: the payload names something that does not exist ({type(problem).__name__} {problem})")
            else:
                self.add(f"{name}: {approval['operation']} was approved without a journal")

    def _own_account(self, approval, number):
        account = self.state.accounts[number]
        if approval["origin_branch"] != account.branch:
            self.add(f"{approval['approval_id']}: account {number} belongs to another branch")
        return account

    def _account_reactivate(self, approval, payload):
        account = self._own_account(approval, payload["accountNo"])
        if account.status == ACTIVE:
            self.findings.add("DORMANCY", f"{approval['approval_id']} reactivates {account.number}, which is active")
        account.status, account.last, account.reactivated = ACTIVE, self.state.today, self.state.today

    def _account_restrict(self, approval, payload):
        self._own_account(approval, payload["accountNo"]).restriction = payload["restriction"]

    def _hold_release(self, approval, payload):
        hold = self.holds[payload["holdId"]]
        account = self._own_account(approval, hold["account_no"])
        if (hold["status"], hold["released_by"], hold["released_at"]) != ("RELEASED", approval["maker"], approval["decided_at"]):
            self.findings.add("CLOSING_STATE", f"{hold['hold_id']} does not fit its release {approval['approval_id']}")
        account.held -= money(hold["amount"])

    def _fx_rate_set(self, approval, payload):
        rates = self.state.rates.get((payload["currency"], payload["rateDate"]))
        if payload["rateDate"] != approval["business_date"] or rates is None or \
                rates != tuple(int(payload[name].replace(".", "")) for name in ("buy", "sell")):
            self.findings.add("FX", f"{approval['approval_id']} does not fit fx_rate.csv")
        self.rate_requests.add((payload["currency"], payload["rateDate"]))

    # ---- one approval -------------------------------------------------------------------------

    def _checked(self, approval):
        """Rules every request obeys, whatever became of it."""
        rules, name, operation = self.rules, approval["approval_id"], approval["operation"]
        maker, checker, status = approval["maker"], approval["checker"], approval["status"]
        if maker not in rules.users or not rules.may(maker, operation):
            self.add(f"{name}: {maker} may not request {operation}")
            return approval
        if approval["approver_roles"] != ",".join(rules.approvers.get(operation, ())):
            self.add(f"{name}: approver roles differ from the contract")
        if approval["policy_reason"] != rules.operations[operation]["approval"]:
            self.add(f"{name}: policy {approval['policy_reason']}")
        if bool(approval["amount"]) != bool(approval["currency"]) or (status == "PENDING") == bool(approval["decided_at"]):
            self.add(f"{name}: incomplete amount or decision")
        if approval["decided_at"] and not approval["business_date"] <= approval["requested_at"][:10] <= approval["decided_at"][:10] \
                <= approval["business_date"]:
            self.add(f"{name}: requested or decided on another date")
        if status in ("APPROVED", "REJECTED"):
            self._check_checker(approval, checker, status == "APPROVED")
        elif checker:
            self.add(f"{name}: {status} with a checker")
        return approval

    def _check_checker(self, approval, checker, with_authority):
        rules, name = self.rules, approval["approval_id"]
        if checker not in rules.users or checker in (approval["maker"], approval["barred_checker"]):
            self.add(f"{name}: {checker or 'nobody'} may not decide")
            return
        role = rules.role(checker)
        if role not in rules.approvers.get(approval["operation"], ()):
            self.add(f"{name}: role {role} may not decide {approval['operation']}")
        if rules.is_branch_scoped(checker) and rules.users[checker]["branch"] != approval["origin_branch"]:
            self.add(f"{name}: {checker} belongs to another branch")
        if with_authority and approval["amount"] and money(approval["amount"]) > rules.authority.get((role, approval["currency"]), 0):
            self.add(f"{name}: {approval['amount']} {approval['currency']} is above the authority of {checker}")

    # ---- one journal --------------------------------------------------------------------------

    def check(self, journal, approval, request):
        """request says which operation the journal comes from, see business.py."""
        rules, maker, operation = self.rules, journal.maker, request.operation
        if maker not in rules.users:
            self.add(f"{journal}: maker {maker} does not exist")
            return
        channels = rules.operations[operation].get("serviceChannels", ()) if maker == SERVICE_USER else STAFF_CHANNELS
        if journal.channel not in channels or not rules.may(maker, operation):
            self.add(f"{journal}: {maker} may not use {operation} on {journal.channel}")
        if rules.is_branch_scoped(maker):
            origin = rules.users[maker]["branch"]
        else:
            origin = request.debited.branch if request.debited else HEAD_OFFICE
        if journal.origin != origin:
            self.findings.add("JOURNAL", f"{journal}: origin {journal.origin}, expected {origin}")
        if self._needs_approval(maker, request):
            self._check_approval(journal, approval, request)
        elif journal.approval or journal.checker or approval:
            self.add(f"{journal}: approved although {maker} needs no approval")

    def _needs_approval(self, maker, request):
        policy = self.rules.operations[request.operation]["approval"]
        if policy == "OVER_AUTHORITY":
            return request.amount > self.rules.authority.get((self.rules.role(maker), request.currency), 0) and not request.is_seed
        return policy == "ALWAYS" or policy == "TILL_DIFFERENCE" and request.is_unusual

    def _check_approval(self, journal, approval, request):
        if approval is None:
            self.add(f"{journal}: {request.operation} needs an approval")
            return
        self.state.approvals["APPROVED"] = self.state.approvals.get("APPROVED", 0) + 1
        amount = money(approval["amount"]) if approval["amount"] else None
        found = (approval["approval_id"], approval["operation"], approval["maker"], approval["checker"], approval["channel"],
                 approval["origin_branch"], approval["till_id"], approval["decided_at"], amount)
        till = "" if request.operation == "TILL_OPEN" else journal.till  # there is no session yet when the request is made
        wanted = (journal.approval, request.operation, journal.maker, journal.checker, journal.channel, journal.origin, till,
                  journal.posted_at, request.amount if request.is_covered else None)
        if found != wanted:
            self.add(f"{journal}: approval {found} differs from the journal {wanted}")

    def finish(self):
        self.until("9999")
        left = self.stream.peek()
        if left:
            self.add(f"{left['approval_id']} names the unknown journal {left['reference']}")
