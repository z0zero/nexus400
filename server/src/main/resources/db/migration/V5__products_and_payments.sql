create table term_deposit (
    account_no        varchar(12) primary key references account,
    linked_account_no varchar(12)    not null references account,
    principal         numeric(19, 2) not null check (principal > 0),
    rate              numeric(9, 6)  not null check (rate >= 0),
    term_months       integer        not null check (term_months > 0),
    start_date        date           not null,
    maturity_date     date           not null,
    instruction       varchar(18)    not null check (instruction in ('PAYOUT', 'ROLLOVER_PRINCIPAL', 'ROLLOVER_ALL')),
    status            varchar(7)     not null default 'ACTIVE' check (status in ('ACTIVE', 'MATURED', 'BROKEN')),
    rollover_count    integer        not null default 0 check (rollover_count >= 0),
    check (maturity_date > start_date),
    check (linked_account_no <> account_no)
);
create index term_deposit_due on term_deposit (maturity_date) where status = 'ACTIVE';
create index term_deposit_by_linked on term_deposit (linked_account_no) where status = 'ACTIVE';

-- One row per finished cycle, so a restarted maturity step cannot pay twice.
create table term_deposit_cycle (
    account_no    varchar(12)    not null references term_deposit,
    maturity_date date           not null,
    processed_on  date           not null,
    instruction   varchar(18)    not null,
    gross         numeric(19, 2) not null check (gross >= 0),
    tax           numeric(19, 2) not null check (tax >= 0),
    journal_no    bigint references journal,
    primary key (account_no, maturity_date)
);

create table loan (
    account_no            varchar(12) primary key references account,
    settlement_account_no varchar(12)    not null references account,
    principal             numeric(19, 2) not null check (principal > 0),
    rate                  numeric(9, 6)  not null check (rate >= 0),
    penalty_rate          numeric(9, 6)  not null check (penalty_rate >= 0),
    term_months           integer        not null check (term_months > 0),
    start_date            date           not null,
    payment               numeric(19, 2) not null check (payment > 0),
    status                varchar(8)     not null default 'ACTIVE' check (status in ('ACTIVE', 'PAID_OFF'))
);
create index loan_by_settlement on loan (settlement_account_no) where status = 'ACTIVE';

create table loan_instalment (
    account_no      varchar(12)    not null references loan,
    instalment_no   integer        not null check (instalment_no > 0),
    due_date        date           not null,
    principal       numeric(19, 2) not null check (principal >= 0),
    interest        numeric(19, 2) not null check (interest >= 0),
    penalty         numeric(19, 2) check (penalty >= 0),
    status          varchar(9)     not null default 'SCHEDULED' check (status in ('SCHEDULED', 'DUE', 'PAID', 'CANCELLED')),
    recognised_on   date,
    paid_on         date,
    paid_journal_no bigint references journal,
    primary key (account_no, instalment_no),
    check ((status = 'PAID') = (paid_on is not null)),
    check (status not in ('DUE', 'PAID') or recognised_on is not null)
);
create index loan_instalment_open on loan_instalment (due_date) where status in ('SCHEDULED', 'DUE');

create table interest_accrual (
    account_no    varchar(12)    not null references account,
    accrual_date  date           not null,
    days          integer        not null check (days > 0),
    balance       numeric(19, 2) not null check (balance > 0),
    rate          numeric(9, 6)  not null check (rate >= 0),
    accrued       numeric(19, 6) not null check (accrued >= 0),
    posted_delta  numeric(19, 2) not null,
    journal_no    bigint references journal,
    primary key (account_no, accrual_date)
);

create table interest_capitalisation (
    account_no  varchar(12)    not null references account,
    period_end  date           not null,
    gross       numeric(19, 2) not null check (gross >= 0),
    tax         numeric(19, 2) not null check (tax >= 0),
    journal_no  bigint references journal,
    primary key (account_no, period_end)
);

create table monthly_fee (
    account_no varchar(12)    not null references account,
    period_end date           not null,
    amount     numeric(19, 2) not null check (amount >= 0),
    journal_no bigint references journal,
    primary key (account_no, period_end)
);

create sequence payment_order_seq;
create table payment_order (
    order_id              varchar(20) primary key default 'PO' || nextval('payment_order_seq'),
    rail                  varchar(6)     not null check (rail in ('BIFAST', 'SKNBI', 'RTGS')),
    account_no            varchar(12)    not null references account,
    to_bank               varchar(140)   not null,
    to_account_no         varchar(140)   not null,
    beneficiary_name      varchar(140)   not null,
    amount                numeric(19, 2) not null check (amount > 0),
    fee                   numeric(19, 2) not null check (fee >= 0),
    status                varchar(8)     not null default 'SENT' check (status in ('SENT', 'SETTLED', 'REJECTED', 'IN_DOUBT')),
    journal_no            bigint         not null unique references journal,
    settlement_journal_no bigint unique references journal,
    business_date         date           not null,
    maker                 varchar(10)    not null references app_user,
    created_at            timestamptz    not null default clock_timestamp(),
    resolved_at           timestamptz,
    -- Answer of the payment rail, also one that came too late to be applied.
    adapter_message       varchar(140),
    check ((status in ('SETTLED', 'REJECTED')) = (settlement_journal_no is not null and resolved_at is not null))
);
alter sequence payment_order_seq owned by payment_order.order_id;
create index payment_order_open on payment_order (status) where status in ('SENT', 'IN_DOUBT');

create sequence suspense_item_seq;
create table suspense_item (
    suspense_id           varchar(20) primary key default 'SU' || nextval('suspense_item_seq'),
    rail                  varchar(6)     not null check (rail in ('BIFAST', 'SKNBI', 'RTGS')),
    to_account_no         varchar(140)   not null,
    amount                numeric(19, 2) not null check (amount > 0),
    currency              varchar(3)     not null references currency,
    reason                varchar(40)    not null,
    sender_bank           varchar(140)   not null,
    sender_name           varchar(140)   not null,
    status                varchar(8)     not null default 'OPEN' check (status in ('OPEN', 'RESOLVED')),
    journal_no            bigint         not null unique references journal,
    resolution_journal_no bigint unique references journal,
    business_date         date           not null,
    created_at            timestamptz    not null default clock_timestamp(),
    resolved_at           timestamptz,
    check ((status = 'OPEN') = (resolution_journal_no is null and resolved_at is null))
);
alter sequence suspense_item_seq owned by suspense_item.suspense_id;
create index suspense_item_open on suspense_item (status) where status = 'OPEN';
