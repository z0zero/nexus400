-- Codes the ledger refers to. Rows come from the contract catalogue at seeding time, never from a migration.

create table branch (
    code varchar(3) primary key,
    name varchar(60) not null,
    city varchar(40) not null,
    kind varchar(12) not null check (kind in ('HEAD_OFFICE', 'BRANCH'))
);

create table currency (
    code          varchar(3) primary key,
    name          varchar(40) not null,
    posting_scale smallint    not null check (posting_scale between 0 and 2)
);

create table gl_account (
    code        varchar(4) primary key,
    name        varchar(60) not null,
    gl_class    varchar(9)  not null check (gl_class in ('ASSET', 'LIABILITY', 'EQUITY', 'INCOME', 'EXPENSE')),
    centralised boolean     not null,
    manual      boolean     not null
);

create table txn_code (
    code               varchar(3) primary key,
    name               varchar(60) not null,
    customer_initiated boolean     not null,
    reversible         boolean     not null
);

create table product (
    code          varchar(10) primary key,
    name          varchar(60)    not null,
    account_class varchar(3)     not null,
    kind          varchar(12)    not null check (kind in ('SAVINGS', 'GIRO', 'TERM_DEPOSIT', 'LOAN')),
    control_gl    varchar(4)     not null references gl_account,
    min_balance   numeric(19, 2) not null check (min_balance >= 0)
);

create table parameter (
    parameter_key   varchar(64) primary key,
    parameter_value varchar(140) not null,
    parameter_type  varchar(10)  not null check (parameter_type in ('RATE', 'MONEY_IDR', 'INTEGER')),
    min_value       integer,
    max_value       integer,
    description     varchar(140) not null,
    updated_by      varchar(10),
    updated_at      timestamptz,
    check ((parameter_type = 'INTEGER') = (min_value is not null and max_value is not null))
);

create table app_user (
    user_id       varchar(10) primary key,
    name          varchar(60)  not null,
    role_code     varchar(20)  not null,
    branch_code   varchar(3)   not null references branch,
    status        varchar(8)   not null default 'ACTIVE' check (status in ('ACTIVE', 'DISABLED')),
    password_hash varchar(100) not null
);

-- One row for the whole bank. Posting transactions hold it in share mode, so a batch cannot close the day under them.
create table business_day (
    id            smallint primary key default 1 check (id = 1),
    business_date date        not null,
    state         varchar(7)  not null check (state in ('OPEN', 'CLOSING', 'CLOSED', 'OPENING')),
    previous_date date        not null,
    check (previous_date < business_date)
);

create table fx_rate (
    currency  varchar(3)     not null references currency,
    rate_date date           not null,
    buy_rate  numeric(15, 6) not null check (buy_rate > 0),
    mid_rate  numeric(15, 6) not null,
    sell_rate numeric(15, 6) not null,
    primary key (currency, rate_date),
    check (buy_rate <= mid_rate and mid_rate <= sell_rate)
);

create table biller (
    biller_code varchar(10) primary key,
    name        varchar(60) not null
);

create table merchant (
    merchant_id varchar(10) primary key,
    name        varchar(60) not null,
    city        varchar(40) not null
);

-- Gap-free numbering per branch and class for customer files, accounts and virtual accounts.
create table number_series (
    series      varchar(12) primary key,
    last_number bigint not null check (last_number >= 0)
);
