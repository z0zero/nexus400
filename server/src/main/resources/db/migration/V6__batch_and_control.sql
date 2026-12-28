create sequence batch_run_seq;
create table batch_run (
    run_id         varchar(20) primary key default 'BR' || nextval('batch_run_seq'),
    kind           varchar(3)  not null check (kind in ('SOD', 'EOD', 'EOM', 'EOY')),
    business_date  date        not null,
    status         varchar(9)  not null default 'RUNNING' check (status in ('RUNNING', 'COMPLETED', 'FAILED')),
    started_by     varchar(10) not null,
    started_at     timestamptz not null default clock_timestamp(),
    completed_at   timestamptz,
    attempt_count  integer     not null default 1 check (attempt_count > 0),
    error_detail   varchar(200),
    constraint batch_run_once unique (kind, business_date),
    check ((status = 'COMPLETED') = (completed_at is not null))
);
alter sequence batch_run_seq owned by batch_run.run_id;

create table batch_step (
    run_id        varchar(20) not null references batch_run,
    step_no       integer     not null check (step_no > 0),
    step_name     varchar(24) not null,
    status        varchar(9)  not null default 'PENDING' check (status in ('PENDING', 'RUNNING', 'COMPLETED', 'FAILED')),
    item_count    integer     not null default 0 check (item_count >= 0),
    journal_count integer     not null default 0 check (journal_count >= 0),
    attempt_count integer     not null default 0 check (attempt_count >= 0),
    started_at    timestamptz,
    completed_at  timestamptz,
    error_detail  varchar(200),
    primary key (run_id, step_no),
    unique (run_id, step_name)
);

create table gl_snapshot (
    business_date   date           not null,
    batch_kind      varchar(3)     not null check (batch_kind in ('EOD', 'EOM', 'EOY')),
    branch_code     varchar(3)     not null references branch,
    gl_code         varchar(4)     not null references gl_account,
    currency        varchar(3)     not null references currency,
    -- Debit minus credit since the first journal.
    closing_balance numeric(19, 2) not null,
    primary key (business_date, batch_kind, branch_code, gl_code, currency)
);

create table year_end_close (
    business_date date        not null,
    branch_code   varchar(3)  not null references branch,
    currency      varchar(3)  not null references currency,
    journal_no    bigint      not null references journal,
    primary key (business_date, branch_code, currency)
);

create sequence recon_run_seq;
create table recon_run (
    recon_id       varchar(20) primary key default 'RC' || nextval('recon_run_seq'),
    business_date  date        not null,
    run_at         timestamptz not null default clock_timestamp(),
    triggered_by   varchar(10) not null,
    overall_result varchar(4)  not null check (overall_result in ('PASS', 'FAIL'))
);
alter sequence recon_run_seq owned by recon_run.recon_id;

create table recon_check (
    recon_id     varchar(20)    not null references recon_run,
    check_no     integer        not null check (check_no > 0),
    check_code   varchar(20)    not null,
    check_result varchar(4)     not null check (check_result in ('PASS', 'FAIL')),
    difference   numeric(19, 2) not null check (difference >= 0),
    detail       varchar(200),
    primary key (recon_id, check_no),
    check ((check_result = 'PASS') = (difference = 0))
);

create sequence exception_item_seq;
create table exception_item (
    exception_id    varchar(20) primary key default 'EX' || nextval('exception_item_seq'),
    type            varchar(24)  not null,
    business_date   date         not null,
    branch_code     varchar(3) references branch,
    amount          numeric(19, 2) check (amount >= 0),
    currency        varchar(3) references currency,
    source_ref      varchar(40),
    detail          varchar(200) not null,
    -- Set for findings that may be raised only once, for example one per reconciliation check and business date.
    unique_marker   varchar(60) unique,
    status          varchar(8)   not null default 'OPEN' check (status in ('OPEN', 'RESOLVED')),
    opened_at       timestamptz  not null default clock_timestamp(),
    resolved_by     varchar(10),
    resolved_at     timestamptz,
    resolution_note varchar(140),
    check ((status = 'RESOLVED') = (resolved_by is not null and resolved_at is not null))
);
alter sequence exception_item_seq owned by exception_item.exception_id;
create index exception_item_open on exception_item (type) where status = 'OPEN';

create sequence risk_flag_seq;
create table risk_flag (
    flag_id          varchar(20) primary key default 'RF' || nextval('risk_flag_seq'),
    rule_code        varchar(20)    not null,
    journal_no       bigint         not null references journal,
    account_no       varchar(12) references account,
    cif_no           varchar(10) references customer,
    amount           numeric(19, 2) not null check (amount > 0),
    business_date    date           not null,
    status           varchar(9)     not null default 'OPEN' check (status in ('OPEN', 'CLEARED', 'ESCALATED')),
    detail           varchar(200)   not null,
    created_at       timestamptz    not null default clock_timestamp(),
    disposed_by      varchar(10),
    disposed_at      timestamptz,
    disposition_note varchar(140),
    constraint risk_flag_once_per_journal unique (rule_code, journal_no),
    check ((status = 'OPEN') = (disposed_by is null and disposed_at is null))
);
alter sequence risk_flag_seq owned by risk_flag.flag_id;
create index risk_flag_open on risk_flag (status) where status = 'OPEN';
