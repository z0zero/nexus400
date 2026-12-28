"""Sizes of the generated bank."""
from dataclasses import dataclass

PROFILES = {"demo": (100, 150, 1_000), "small": (1_000, 1_500, 10_000), "medium": (10_000, 15_000, 100_000),
            "large": (100_000, 150_000, 1_000_000)}
DEFAULT_SEED = 400
NUMBERS_PER_SERIES = 999_999
# Rounded up from measurements of the fixed profiles and three stress runs, see README.md. Used for the warnings only.
BYTES_PER_TRANSACTION = 400
BYTES_PER_ACCOUNT = 2_100
BYTES_PER_CUSTOMER = 1_700
DATABASE_FACTOR = 3


@dataclass(frozen=True)
class Profile:
    name: str
    customers: int
    accounts: int
    transactions: int
    seed: int = DEFAULT_SEED
    open_tills: bool = False

    def __post_init__(self):
        if self.customers < 60:
            raise ValueError("At least 60 customers are needed to hold every kind of account.")
        if not self.customers * 13 <= self.accounts * 10 <= self.customers * 50:
            raise ValueError("The number of accounts must lie between 1.3 and 5 times the number of customers.")
        if self.transactions < 6 * self.accounts:
            raise ValueError("At least 6 transactions per account are needed for the scheduled business.")
        if self.accounts * 45 // 100 > NUMBERS_PER_SERIES:
            raise ValueError("A branch has six digits for the accounts of a product class. Use at most 2,200,000 accounts.")

    @property
    def csv_bytes(self):
        return self.transactions * BYTES_PER_TRANSACTION + self.accounts * BYTES_PER_ACCOUNT + self.customers * BYTES_PER_CUSTOMER

    @property
    def database_bytes(self):
        return self.csv_bytes * DATABASE_FACTOR


def profile(name, seed=DEFAULT_SEED, open_tills=False, sizes=None):
    """A fixed profile, or stress with its sizes."""
    if name == "stress":
        if not sizes or None in sizes:
            raise ValueError("stress needs --customers, --accounts and --transactions.")
    elif any(value is not None for value in sizes or ()):
        raise ValueError(f"The sizes of {name} are fixed. Use the profile stress for other sizes.")
    else:
        sizes = PROFILES[name]
    return Profile(name, *sizes, seed=seed, open_tills=open_tills)
