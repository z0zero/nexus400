create table customer (
    cif_no      varchar(10) primary key,
    branch_code varchar(3)   not null references branch,
    name        varchar(140) not null,
    type        varchar(10)  not null check (type in ('INDIVIDUAL', 'CORPORATE')),
    risk_rating varchar(6)   not null check (risk_rating in ('LOW', 'MEDIUM', 'HIGH')),
    status      varchar(8)   not null default 'ACTIVE' check (status in ('ACTIVE', 'INACTIVE')),
    email       varchar(140) not null default '',
    phone       varchar(140) not null default '',
    opened_on   date         not null
);
create index customer_by_name on customer (lower(name));

create table account (
    account_no           varchar(12) primary key,
    cif_no               varchar(10)    not null references customer,
    branch_code          varchar(3)     not null references branch,
    product_code         varchar(10)    not null references product,
    control_gl           varchar(4)     not null references gl_account,
    currency             varchar(3)     not null references currency,
    status               varchar(8)     not null default 'ACTIVE' check (status in ('ACTIVE', 'INACTIVE', 'DORMANT', 'CLOSED')),
    restriction          varchar(6)     not null default 'NONE' check (restriction in ('NONE', 'DEBIT', 'CREDIT', 'ALL')),
    ledger_balance       numeric(19, 2) not null default 0,
    accrued_interest     numeric(19, 6) not null default 0 check (accrued_interest >= 0),
    accrued_posted       numeric(19, 2) not null default 0 check (accrued_posted >= 0),
    opened_on            date           not null,
    closed_on            date,
    last_customer_txn_on date,
    reactivated_on       date,
    constraint account_never_overdrawn check (ledger_balance >= 0),
    constraint account_closed_is_empty check (status <> 'CLOSED' or ledger_balance = 0 and accrued_posted = 0),
    constraint account_closed_has_date check ((status = 'CLOSED') = (closed_on is not null)),
    -- Target of the journal line key: a line can only name an account together with its own branch, GL and currency.
    constraint account_posting_identity unique (account_no, branch_code, control_gl, currency)
) with (fillfactor = 80);
create index account_by_customer on account (cif_no);

create sequence account_hold_seq;
create table account_hold (
    hold_id     varchar(20) primary key default 'HD' || nextval('account_hold_seq'),
    account_no  varchar(12)    not null references account,
    amount      numeric(19, 2) not null check (amount > 0),
    reason      varchar(140)   not null,
    status      varchar(8)     not null default 'ACTIVE' check (status in ('ACTIVE', 'RELEASED')),
    placed_by   varchar(10)    not null,
    placed_at   timestamptz    not null default clock_timestamp(),
    released_by varchar(10),
    released_at timestamptz,
    check ((status = 'RELEASED') = (released_by is not null and released_at is not null))
);
alter sequence account_hold_seq owned by account_hold.hold_id;
create index account_hold_active on account_hold (account_no) where status = 'ACTIVE';

create table virtual_account (
    va_no      varchar(14) primary key,
    name       varchar(140) not null,
    account_no varchar(12)  not null references account,
    status     varchar(6)   not null default 'ACTIVE' check (status in ('ACTIVE', 'CLOSED'))
);
create index virtual_account_by_account on virtual_account (account_no);

-- Customer debits per channel and business date, fees excluded. Guarded by the lock on the account row.
create table channel_usage (
    account_no    varchar(12)    not null references account,
    channel       varchar(10)    not null,
    business_date date           not null,
    amount        numeric(19, 2) not null check (amount > 0),
    primary key (account_no, channel, business_date)
);
