create sequence journal_no_seq;

create table journal (
    journal_no     bigint primary key,
    reference      varchar(20) generated always as ('NX' || journal_no::text) stored unique,
    txn_code       varchar(3)     not null references txn_code,
    business_date  date           not null,
    value_date     date           not null,
    origin_branch  varchar(3)     not null references branch,
    channel        varchar(10)    not null,
    maker          varchar(10)    not null,
    checker        varchar(10),
    narrative      varchar(140),
    request_key    varchar(64),
    approval_id    varchar(20) references approval,
    correlation_id varchar(64),
    reversal_of    bigint unique references journal,
    till_id        varchar(20) references till,
    amount         numeric(19, 2) not null check (amount > 0),
    currency       varchar(3)     not null references currency,
    line_count     integer        not null check (line_count >= 2),
    posted_at      timestamptz    not null default clock_timestamp(),
    -- The transaction that posts the journal is the only one that may add its lines.
    posting_xid    xid8           not null default pg_current_xact_id(),
    constraint journal_value_date check (value_date = business_date),
    constraint journal_second_person check (checker <> maker),
    constraint journal_reversal_code check ((txn_code = 'REV') = (reversal_of is not null))
);
alter sequence journal_no_seq owned by journal.journal_no;
create index journal_by_date on journal (business_date, journal_no);
create index journal_by_request on journal (request_key);

create table journal_line (
    journal_no    bigint         not null references journal,
    line_no       integer        not null check (line_no > 0),
    business_date date           not null,
    branch_code   varchar(3)     not null references branch,
    gl_code       varchar(4)     not null references gl_account,
    account_no    varchar(12),
    currency      varchar(3)     not null references currency,
    dr_cr         char(1)        not null check (dr_cr in ('D', 'C')),
    amount        numeric(19, 2) not null check (amount > 0),
    balance_after numeric(19, 2),
    primary key (journal_no, line_no),
    constraint journal_line_account foreign key (account_no, branch_code, gl_code, currency)
        references account (account_no, branch_code, control_gl, currency),
    constraint journal_line_balance check ((account_no is null) = (balance_after is null))
);
create index journal_line_by_account on journal_line (account_no, journal_no) where account_no is not null;
-- Vault cash is summed under the vault lock.
create index journal_line_vault on journal_line (branch_code, currency) include (dr_cr, amount) where gl_code = '1010';
create index journal_line_by_gl on journal_line (business_date, branch_code, gl_code, currency) include (dr_cr, amount);

create function refuse_change() returns trigger language plpgsql as
$$
begin
    raise exception '% is append-only, % refused', tg_table_name, tg_op using errcode = 'restrict_violation';
end
$$;

create trigger journal_append_only before update or delete on journal for each row execute function refuse_change();
create trigger journal_no_truncate before truncate on journal for each statement execute function refuse_change();
create trigger journal_line_append_only before update or delete on journal_line for each row execute function refuse_change();
create trigger journal_line_no_truncate before truncate on journal_line for each statement execute function refuse_change();
create trigger audit_log_append_only before update or delete on audit_log for each row execute function refuse_change();
create trigger audit_log_no_truncate before truncate on audit_log for each statement execute function refuse_change();
create trigger audit_seal_append_only before update or delete on audit_seal for each row execute function refuse_change();
create trigger audit_seal_no_truncate before truncate on audit_seal for each statement execute function refuse_change();

create function admit_journal_line() returns trigger language plpgsql as
$$
declare
    header record;
begin
    select business_date, posting_xid into header from journal where journal_no = new.journal_no;
    if header.posting_xid is distinct from pg_current_xact_id() then
        raise exception 'journal % is not open for lines', new.journal_no using errcode = 'restrict_violation';
    end if;
    new.business_date := header.business_date;
    return new;
end
$$;
create trigger journal_line_admission before insert on journal_line for each row execute function admit_journal_line();

-- Runs once per journal at commit, after all lines are present. Balance per branch and currency implies balance per currency.
create function verify_journal() returns trigger language plpgsql as
$$
begin
    if (select count(*) from journal_line where journal_no = new.journal_no) <> new.line_count then
        raise exception 'journal % does not have % lines', new.journal_no, new.line_count using errcode = 'integrity_constraint_violation';
    end if;
    if exists (select 1
               from journal_line
               where journal_no = new.journal_no
               group by branch_code, currency
               having sum(case dr_cr when 'D' then amount else -amount end) <> 0) then
        raise exception 'journal % is not balanced', new.journal_no using errcode = 'integrity_constraint_violation';
    end if;
    return null;
end
$$;
create constraint trigger journal_balanced after insert on journal
    deferrable initially deferred for each row execute function verify_journal();
