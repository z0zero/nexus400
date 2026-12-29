"""Command pipeline (SPEC section 4): permission, request key, shape, idempotency, day, checks, approval, posting."""
import copy
import hashlib
import json
import re
from datetime import date
from types import SimpleNamespace as Record

from . import batch
from .bank import Bank, Rejected, compact_json, require
from .money import D, MAX_AMOUNT, PLAIN_DECIMAL, ZERO
from .operations import OPERATIONS

REQUEST_KEY = re.compile(r"[A-Za-z0-9._:-]{8,64}")
LENGTH_LIMITS = {"text": 140, "ref": 64}
TEXT_KINDS = ("text", "ref")
WHITESPACE = " \t\n\r"
CONTROL = re.compile(r"[\x00-\x1f\x7f-\x9f]")
FIELD_NAME = re.compile(r"[A-Za-z0-9]{1,40}")
MAX_LINES = 500
MIN_LINES = {"GL_JOURNAL": 2}  # any other list needs one line
STAFF_CHANNELS = ("TELLER", "5250")
STORED = ("POSTED", "COMPLETED", "PENDING_APPROVAL")
ROLLED_BACK = ("AFTER_DEBIT", "BEFORE_COMMIT")


class Oracle:
    def __init__(self, overrides=None):
        self.bank = Bank(overrides)

    def execute(self, operation, actor, channel, key, payload, fault=None):
        """Run one command and return its result as a dictionary. fault arms a sandbox fault for this command only."""
        arguments = (operation, actor, channel, key, payload)
        self.bank.fault = fault
        if fault in ROLLED_BACK and self._reaches(fault, arguments):
            result = {**refusal("FAILED", Rejected("FAULT_INJECTED")), "approvalId": None, "replayed": False,
                      "businessDate": str(self.bank.today), "operation": operation, "effectOperation": operation}
        else:
            result = self._run(*arguments)
        self._record(*arguments, result)
        return result

    def _reaches(self, fault, arguments):
        """Try the command on a copy. A rejected command, a replay or one without a debit fails at no point."""
        trial = copy.deepcopy(self)
        result = trial._run(*arguments)
        if fault == "AFTER_DEBIT":
            return len(trial.bank.journals) > len(self.bank.journals)
        return result["status"] in STORED and not result["replayed"]

    def _record(self, operation, actor, channel, key, payload, result):
        """Audit record with the columns of V_AUDIT. The oracle has no clock, so occurred_at and execution_ms are missing.

        A replay is recorded on the day it arrives, not on the day of the stored result.
        """
        bank, user, number = self.bank, self.bank.users.get(actor), len(self.bank.audit) + 1
        bank.audit.append({
            "audit_no": number, "business_date": str(bank.today) if result["replayed"] else result["businessDate"], "user_id": actor, "role_code": user and user.role,
            "branch_code": user and user.branch, "channel": channel if channel in bank.channels else "NONE", "operation": operation,
            "request_key": key if is_request_key(key) else None, "outcome": result["status"], "replayed": "Y" if result["replayed"] else "N", "error_code": result["error"],
            "reference": result["reference"], "approval_id": result["approvalId"], "correlation_id": f"oracle-{number}",
            "payload_digest": hashlib.sha256(compact_json(without_nulls(payload)).encode()).hexdigest() if has_utf8_form(payload) else None})

    def _run(self, operation, actor, channel, key, payload):
        bank, user = self.bank, self.bank.users.get(actor)
        received = payload
        command = Record(operation=operation, user=user, channel=channel, key=key, payload=payload, origin=None,
                         maker=actor, checker=None, till=None)
        command.payload = payload = without_blanks(payload)
        spent = operation
        try:
            rules = bank.operations[operation]
            command.payload = payload = trimmed(rules["payload"], payload)
            require(user and rules["permission"] in bank.roles[user.role]["permissions"], "FORBIDDEN")
            require(is_request_key(key), "IDEMPOTENCY_KEY_REQUIRED", "requestKey")
            service = bank.roles[user.role].get("service", False)
            require(channel in (rules.get("serviceChannels", ()) if service else STAFF_CHANNELS), "VALIDATION_FAILED", "channel")
            require(has_utf8_form(received), "VALIDATION_FAILED")
            check_shape(rules["payload"], payload, MIN_LINES.get(operation, 1))
            print_ = fingerprint(command, rules["payload"])
            if key in bank.idempotency:
                stored_print, stored = bank.idempotency[key]
                require(stored_print == print_, "IDEMPOTENCY_KEY_REUSED", "requestKey")
                return {**stored, "replayed": True}
            if operation in ("APPROVE", "REJECT"):
                spent, result = self._decide(command)
            else:
                result = self._submit(command)
        except Rejected as failure:
            result = refusal("REJECTED", failure)
        result = {"approvalId": None, "field": None, "replayed": False, "businessDate": str(bank.today), **result,
                  "operation": operation, "effectOperation": spent}
        if result["status"] in STORED:
            bank.idempotency[key] = (print_, result)
        return result

    def _check(self, command):
        """Checks 5 and 6: open business day, then the operation's own checks."""
        if self.bank.operations[command.operation]["financial"]:
            require(self.bank.day_state == "OPEN", "BUSINESS_DAY_CLOSED")
        return OPERATIONS[command.operation](self.bank, command)

    def _within_authority(self, role, item):
        """item is a plan or a stored approval. Without an amount no authority is needed."""
        return item.amount is None or item.amount <= D(self.bank.authority.get(item.currency, {}).get(role, ZERO))

    def _may_decide(self, role, request):
        """Only FINANCE decides on the reversal of a manual journal, and it decides on no other reversal."""
        listed = role in self.bank.approver_roles[request.operation]
        if request.operation != "REVERSAL":
            return listed
        manual = self.bank.by_reference[request.payload["reference"]].code == "GLJ"
        return listed and manual == (role == "FINANCE")

    def _involved(self, request):
        """Users who may not decide: the maker, the maker of the order to resolve and the owner of the till to close."""
        users = {request.maker}
        if request.operation == "ORDER_RESOLVE":
            users.add(self.bank.orders[request.payload["orderId"]].maker)
        if request.operation == "TILL_CLOSE":
            users.add(request.payload.get("tellerId", request.maker))
        return users

    def _submit(self, command):
        bank, plan = self.bank, self._check(command)
        needs_approval = {"NEVER": False, "ALWAYS": True, "TILL_DIFFERENCE": plan.unusual,
                          "OVER_AUTHORITY": not self._within_authority(command.user.role, plan)}
        if needs_approval[bank.operations[command.operation]["approval"]]:
            number = bank.new_id("AP")
            bank.approvals[number] = Record(id=number, command=command, amount=plan.amount, currency=plan.currency, status="PENDING")
            return {"status": "PENDING_APPROVAL", "reference": None, "approvalId": number, "error": None, "result": {}}
        return self._apply(plan)

    def _apply(self, plan):
        known = set(self.bank.risk_flags)
        outcome = plan.apply()
        raised = [number for number in self.bank.risk_flags if number not in known]
        if raised and outcome["status"] == "POSTED":
            outcome["result"]["riskFlags"] = raised
        return outcome

    def _decide(self, command):
        bank, checker = self.bank, command.user
        approval = bank.approvals.get(command.payload["approvalId"])
        require(approval, "APPROVAL_NOT_FOUND", "approvalId")
        require(approval.status == "PENDING", "APPROVAL_NOT_PENDING", "approvalId")
        request = approval.command
        require(checker.id not in self._involved(request), "SELF_APPROVAL_FORBIDDEN", "approvalId")
        require(self._may_decide(checker.role, request), "AUTHORITY_INSUFFICIENT", "approvalId")
        require(bank.roles[checker.role]["scope"] == "BANK" or checker.branch == request.origin, "BRANCH_SCOPE", "approvalId")
        if command.operation == "REJECT":
            approval.status = "REJECTED"
            return request.operation, {"status": "COMPLETED", "reference": None, "error": None, "result": {"approvalStatus": "REJECTED"}}
        require(self._within_authority(checker.role, approval), "AUTHORITY_INSUFFICIENT", "approvalId")
        plan = self._check(request)
        require(self._within_authority(checker.role, plan), "AUTHORITY_INSUFFICIENT", "approvalId")
        request.checker = checker.id
        outcome = self._apply(plan)
        approval.status = "APPROVED"
        outcome["result"]["approvalStatus"] = "APPROVED"
        return request.operation, outcome


def refusal(status, failure):
    return {"status": status, "reference": None, "error": str(failure), "field": failure.field, "result": {}}


# ---- payload shape and fingerprint -----------------------------------------------------------------

def is_request_key(key):
    return isinstance(key, str) and REQUEST_KEY.fullmatch(key) is not None


def has_utf8_form(payload):
    """False when a name or a text holds half of a surrogate pair, which no engine could store unchanged."""
    try:
        return bool(compact_json(payload).encode())
    except UnicodeEncodeError:
        return False


def split_fields(text):
    """Split 'a:x,b:enum(p,q)' on the commas outside parentheses."""
    return re.findall(r"[^,()]+(?:\([^)]*\))?", text)


def without_blanks(value):
    """Blank text and null count as missing, before the shape check and the fingerprint."""
    if isinstance(value, dict):
        return {k: without_blanks(v) for k, v in value.items() if v is not None and not (isinstance(v, str) and not v.strip(WHITESPACE))}
    return [without_blanks(v) for v in value] if isinstance(value, list) else value


def trimmed(spec, payload):
    """Remove whitespace around identifiers and free text, also inside lists."""
    def tidy(kind, value):
        if isinstance(value, str) and kind in TEXT_KINDS:
            return value.strip(WHITESPACE)
        if isinstance(value, list) and kind.startswith("list("):
            fields = dict(field.split(":", 1) for field in split_fields(kind[5:-1]))
            return [{k: tidy(fields.get(k, ""), v) for k, v in entry.items()} if isinstance(entry, dict) else entry for entry in value]
        return value
    return {name: tidy(spec.get(name, "").rstrip("?"), value) for name, value in payload.items()}


def without_nulls(value):
    if isinstance(value, dict):
        return {k: without_nulls(v) for k, v in value.items() if v is not None}
    return [without_nulls(v) for v in value] if isinstance(value, list) else value


def check_shape(spec, payload, least=1):
    """Object by object: unknown fields first, then the fields in the order of the catalogue. Every amount comes last."""
    amounts = []
    check_fields(spec, payload, "", amounts, least)
    for path, value in amounts:
        require(isinstance(value, str) and PLAIN_DECIMAL.fullmatch(value), "AMOUNT_INVALID", path)
        require(D(value) <= MAX_AMOUNT and (D(value) > 0 or path == "countedAmount"), "AMOUNT_INVALID", path)
    if "kind" in spec:
        fault = payload.get("failAtStep")
        require(fault is None or fault in dict(batch.STEPS[payload["kind"]]), "VALIDATION_FAILED", "failAtStep")


def check_fields(spec, record, prefix, amounts, least=1):
    for name in record:
        require(name in spec, "VALIDATION_FAILED", prefix + name if FIELD_NAME.fullmatch(name) else None)
    for name, kind in spec.items():
        value, optional, path = record.get(name), kind.endswith("?"), prefix + name
        if value is None:
            require(optional, "VALIDATION_FAILED", path)
        else:
            check_value(path, kind.rstrip("?"), value, amounts, least)


def check_value(path, kind, value, amounts, least):
    if kind.startswith("list("):
        require(isinstance(value, list) and least <= len(value) <= MAX_LINES, "VALIDATION_FAILED", path)
        fields = dict(field.split(":", 1) for field in split_fields(kind[5:-1]))
        for index, entry in enumerate(value):
            require(isinstance(entry, dict), "VALIDATION_FAILED", f"{path}[{index}]")
            check_fields(fields, entry, f"{path}[{index}].", amounts)
    elif kind == "int":
        require(type(value) is int, "VALIDATION_FAILED", path)
    elif kind == "money":
        amounts.append((path, value))
    else:
        require(isinstance(value, str) and len(value) <= LENGTH_LIMITS.get(kind, 64), "VALIDATION_FAILED", path)
        require(kind not in TEXT_KINDS or not CONTROL.search(value), "VALIDATION_FAILED", path)
        if kind == "date":
            require(is_date(value), "VALIDATION_FAILED", path)
        elif kind.startswith("enum("):
            require(value in kind[5:-1].split(","), "VALIDATION_FAILED", path)


def is_date(value):
    try:
        return str(date.fromisoformat(value)) == value
    except ValueError:
        return False


def fingerprint(command, spec):
    def canonical(name, value):
        if isinstance(value, dict):
            return {k: canonical(k, v) for k, v in value.items()}
        if isinstance(value, list):
            return [canonical(name, v) for v in value]
        is_money = spec.get(name) == "money" or name == "amount"
        return format(D(value).normalize(), "f") if is_money else value
    content = [command.operation, command.maker, command.channel, canonical("", command.payload)]
    return hashlib.sha256(json.dumps(content, sort_keys=True).encode()).hexdigest()
