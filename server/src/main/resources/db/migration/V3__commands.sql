-- Results that changed the bank, remembered by request key.
create table idempotency_record (
    request_key   varchar(64) primary key,
    fingerprint   char(64)    not null,
    user_id       varchar(10) not null references app_user,
    operation     varchar(24) not null,
    channel       varchar(10) not null,
    business_date date        not null,
    result        text        not null,
    created_at    timestamptz not null default clock_timestamp()
);

create sequence till_seq;
create table till (
    till_id        varchar(20) primary key default 'TL' || nextval('till_seq'),
    user_id        varchar(10)    not null references app_user,
    branch_code    varchar(3)     not null references branch,
    business_date  date           not null,
    currency       varchar(3)     not null references currency,
    opening_amount numeric(19, 2) not null check (opening_amount > 0),
    cash_in        numeric(19, 2) not null default 0 check (cash_in >= 0),
    cash_out       numeric(19, 2) not null default 0 check (cash_out >= 0),
    counted_amount numeric(19, 2) check (counted_amount >= 0),
    status         varchar(6)     not null default 'OPEN' check (status in ('OPEN', 'CLOSED')),
    opened_at      timestamptz    not null default clock_timestamp(),
    closed_at      timestamptz,
    -- The user who requested the closing. A supervisor may close the till of a colleague.
    closed_by      varchar(10) references app_user,
    constraint till_never_negative check (opening_amount + cash_in >= cash_out),
    constraint till_closed_is_counted check ((status = 'CLOSED') = (counted_amount is not null and closed_at is not null))
);
alter sequence till_seq owned by till.till_id;
create unique index till_one_open_per_user on till (user_id) where status = 'OPEN';

create sequence approval_seq;
create table approval (
    approval_id     varchar(20) primary key default 'AP' || nextval('approval_seq'),
    operation       varchar(24)  not null,
    channel         varchar(10)  not null,
    origin_branch   varchar(3)   not null references branch,
    maker           varchar(10)  not null references app_user,
    checker         varchar(10) references app_user,
    status          varchar(8)   not null default 'PENDING' check (status in ('PENDING', 'APPROVED', 'REJECTED', 'EXPIRED')),
    policy_reason   varchar(15)  not null check (policy_reason in ('ALWAYS', 'OVER_AUTHORITY', 'TILL_DIFFERENCE')),
    -- Comma-separated roles that may decide, and a person who may not although they did not make the request.
    approver_roles  varchar(100) not null,
    barred_checker  varchar(10) references app_user,
    amount          numeric(19, 2) check (amount >= 0),
    currency        varchar(3) references currency,
    payload         text         not null,
    summary         varchar(200) not null,
    request_key     varchar(64)  not null unique,
    correlation_id  varchar(64)  not null,
    -- Cash moves in the session that was open when the request was made, even if its owner has opened another one since.
    till_id         varchar(20) references till,
    business_date   date         not null,
    requested_at    timestamptz  not null default clock_timestamp(),
    decided_at      timestamptz,
    decision_reason varchar(140),
    reference       varchar(20),
    constraint approval_needs_second_person check (checker <> maker and checker <> coalesce(barred_checker, '')),
    constraint approval_amount_has_currency check ((amount is null) = (currency is null)),
    constraint approval_decision_is_dated check ((status = 'PENDING') = (decided_at is null)),
    constraint approval_decision_is_signed check (status not in ('APPROVED', 'REJECTED') or checker is not null)
);
alter sequence approval_seq owned by approval.approval_id;
create index approval_by_status on approval (status, requested_at);

create table audit_log (
    audit_no       bigint generated always as identity primary key,
    occurred_at    timestamptz not null default clock_timestamp(),
    business_date  date        not null,
    user_id        varchar(10) not null,
    role_code      varchar(20) not null,
    branch_code    varchar(3)  not null,
    channel        varchar(10) not null,
    operation      varchar(24) not null,
    request_key    varchar(64),
    outcome        varchar(16) not null check (outcome in ('POSTED', 'PENDING_APPROVAL', 'COMPLETED', 'REJECTED', 'FAILED')),
    replayed       boolean     not null,
    error_code     varchar(7),
    reference      varchar(20),
    approval_id    varchar(20),
    correlation_id varchar(64) not null,
    payload_digest char(64),
    execution_ms   integer     not null check (execution_ms >= 0),
    check ((outcome in ('REJECTED', 'FAILED')) = (error_code is not null))
);
create index audit_log_by_date on audit_log (business_date, audit_no);
create index audit_log_by_user on audit_log (user_id, audit_no);

create table audit_seal (
    business_date   date primary key,
    record_count    bigint      not null check (record_count >= 0),
    first_audit_no  bigint,
    last_audit_no   bigint,
    digest          char(64)    not null,
    previous_digest char(64),
    sealed_at       timestamptz not null default clock_timestamp()
);
