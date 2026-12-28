"""Everything the generator takes from contracts/: codes, limits, fees, rates, staff and the core seed."""
import hashlib
import json
from datetime import date
from pathlib import Path

from .bankcalendar import BusinessCalendar, History
from .money import cents, millionths

DEFAULT_CONTRACTS = Path(__file__).resolve().parents[3] / "contracts"
FILES = ["catalog/branches.json", "catalog/calendar.json", "catalog/currencies.json", "catalog/gl-accounts.json", "catalog/limits.json",
         "catalog/operations.json", "catalog/parameters.json", "catalog/products.json", "catalog/roles.json", "catalog/txn-codes.json",
         "fixtures/seed-core.json"]
SAVINGS, GIRO, TERM_DEPOSIT, LOAN = range(4)
KINDS = {"SAVINGS": SAVINGS, "GIRO": GIRO, "TERM_DEPOSIT": TERM_DEPOSIT, "LOAN": LOAN}
HEAD_OFFICE = 0


class Product:
    __slots__ = ("code", "name", "kind", "account_class", "gl", "tiers", "fee", "term", "rate", "minimum", "maximum", "penalty_rate",
                 "provision_rate")

    def __init__(self, row):
        self.code, self.name, self.kind = row["code"], row["name"], KINDS[row["kind"]]
        self.account_class, self.gl = row["class"], row["controlGl"]
        self.tiers = [(cents(tier["minBalance"]), millionths(tier["rate"])) for tier in reversed(row.get("rateTiers", []))]
        self.fee = cents(row.get("monthlyFee", "0"))
        self.term = row.get("termMonths", 0)
        self.rate = millionths(row.get("rate", "0"))
        self.minimum = cents(row.get("minPlacement", row.get("minPrincipal", "0")))
        self.maximum = cents(row.get("maxPrincipal", "0"))
        self.penalty_rate = millionths(row.get("penaltyRate", "0"))
        self.provision_rate = millionths(row.get("provisionFeeRate", "0"))
        if cents(row.get("minBalance", "0")):
            raise ValueError(f"{self.code}: a minimum balance is not supported by the generator")


class Contract:
    def __init__(self, folder=DEFAULT_CONTRACTS):
        self.digests, documents = {}, {}
        for name in FILES:
            content = (Path(folder) / name).read_bytes()
            self.digests[name] = hashlib.sha256(content).hexdigest()
            documents[name.rsplit("/", 1)[-1]] = json.loads(content)
        self.branches = documents["branches.json"]["branches"]
        self.branch_codes = [row["code"] for row in self.branches]
        self.branch_index = {code: index for index, code in enumerate(self.branch_codes)}
        self.currency_rows = documents["currencies.json"]["currencies"]
        # Alphabetical, so that the index order is the order the contract asks for.
        self.currencies = sorted(self.currency_rows, key=lambda row: row["code"])
        self.currency_codes = [row["code"] for row in self.currencies]
        self.currency_index = {code: index for index, code in enumerate(self.currency_codes)}
        self.idr = self.currency_index["IDR"]
        self.units = [10 ** (2 - row["postingScale"]) for row in self.currencies]
        self.gl_accounts = documents["gl-accounts.json"]["accounts"]
        self.gl_class = {row["code"]: row["class"] for row in self.gl_accounts}
        self.txn_codes = documents["txn-codes.json"]["txnCodes"]
        self.customer_initiated = frozenset(row["code"] for row in self.txn_codes if row["customerInitiated"])
        self.product_rows = documents["products.json"]["products"]
        self.products = [Product(row) for row in self.product_rows]
        self.product_index = {product.code: index for index, product in enumerate(self.products)}
        self.parameters = documents["parameters.json"]["parameters"]
        self._limits(documents["limits.json"])
        self._people(documents["roles.json"], documents["operations.json"], documents["seed-core.json"])
        self.seed = documents["seed-core.json"]
        self.calendar = BusinessCalendar(documents["calendar.json"])
        self.business_date = date.fromisoformat(self.seed["businessDate"])
        self.history = History(self.calendar, self.business_date)

    def product(self, code):
        return self.products[self.product_index[code]]

    def parameter(self, key):
        return next(row["value"] for row in self.parameters if row["key"] == key)

    def _limits(self, limits):
        self.fees = {row["code"]: cents(row["amount"]) for row in limits["fees"] if row["currency"] == "IDR"}
        self.rails = {row["rail"]: {"gl": row["settlementGl"], "minimum": cents(row["minAmount"]), "maximum": cents(row["maxAmount"]),
                                    "fee": cents(row["fee"])} for row in limits["rails"]}
        self.channel_limits = {row["channel"]: (cents(row["perTransaction"]), cents(row["daily"])) for row in limits["channelLimits"]}
        self.authority = {(role, self.currency_index[currency]): cents(amount)
                          for currency, roles in limits["roleAuthority"].items() for role, amount in roles.items()}
        self.till_difference_authority = {role: cents(amount) for role, amount in limits["tillDifferenceAuthority"].items()}

    def _people(self, roles, operations, seed):
        self.scope = {row["code"]: row["scope"] for row in roles["roles"]}
        self.users = {row["userId"]: row for row in seed["users"]}
        self.approver_roles = operations["approverRoles"]
        self.policy = {row["code"]: row["approval"] for row in operations["operations"]}

    def staff(self, role, branch=None):
        """User identifiers with a role, in seed order. branch is an index."""
        return [row["userId"] for row in self.users.values()
                if row["role"] == role and (branch is None or row["branch"] == self.branch_codes[branch])]
