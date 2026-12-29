-- Sandbox only: the command migrate applies this script with the profile sandbox. It is absent from any other installation.

-- Remembers where the seed ended, so that everything posted since can be told apart from it.
create table if not exists sandbox_seed (
    id              smallint primary key default 1 check (id = 1),
    name            varchar(20) not null,
    last_journal_no bigint      not null,
    seeded_at       timestamptz not null default clock_timestamp()
);

create or replace function is_sandbox() returns boolean language sql stable as
$$
select coalesce(shobj_description(oid, 'pg_database'), '') ilike '%nexus400 sandbox%' from pg_database where datname = current_database()
$$;

-- The mark is the comment of the database, which only its owner can write. A bank that did not come from a sandbox never gets it.
do
$$
begin
    if is_sandbox() then
        return;
    end if;
    if exists (select from branch) and not exists (select from sandbox_seed) then
        raise exception 'database % holds a bank that is no sandbox', current_database()
            using hint = 'Use an empty database, or run the migrations without the profile sandbox.';
    end if;
    execute format('comment on database %I is %L', current_database(), concat_ws('. ',
        (select shobj_description(oid, 'pg_database') from pg_database where datname = current_database()), 'Nexus400 sandbox'));
end
$$;

-- The next two functions run with the rights of the owner. The login of the server may call them and cannot do on its own what they do.
create or replace function require_sandbox() returns void language plpgsql set search_path = nexus, pg_temp as
$$
begin
    if not is_sandbox() then
        raise exception 'database % is not marked as a sandbox', current_database() using errcode = 'insufficient_privilege';
    end if;
end
$$;

-- Replacing the whole bank is the single sanctioned exception to append-only tables. It works in one transaction, so no other session
-- can ever see the triggers disabled. Seeding afterwards runs with every trigger and constraint active.
create or replace function sandbox_truncate() returns void language plpgsql security definer set search_path = nexus, pg_temp as
$$
begin
    perform require_sandbox();

    -- Whoever works in the bank holds one of these three from its first statement on: a batch the lock of its whole run, a command
    -- the request keys or the business day, a query the request keys. So the reset waits here until everybody is done, while it
    -- holds nothing they could wait for, and whoever comes later waits for the reset.
    perform pg_advisory_xact_lock(400401);
    lock table idempotency_record, business_day in access exclusive mode;

    alter table journal disable trigger journal_no_truncate;
    alter table journal_line disable trigger journal_line_no_truncate;
    alter table audit_log disable trigger audit_log_no_truncate;
    alter table audit_seal disable trigger audit_seal_no_truncate;

    truncate risk_flag, exception_item, recon_check, recon_run, year_end_close, gl_snapshot, batch_step, batch_run,
        suspense_item, payment_order, monthly_fee, interest_capitalisation, interest_accrual, loan_instalment, loan,
        term_deposit_cycle, term_deposit, journal_line, journal, audit_seal, audit_log, till, approval, idempotency_record,
        channel_usage, virtual_account, account_hold, account, customer, number_series, merchant, biller, fx_rate,
        business_day, app_user, parameter, product, txn_code, gl_account, currency, branch,
        sandbox_seed
        restart identity;

    alter table journal enable trigger journal_no_truncate;
    alter table journal_line enable trigger journal_line_no_truncate;
    alter table audit_log enable trigger audit_log_no_truncate;
    alter table audit_seal enable trigger audit_seal_no_truncate;
end
$$;

-- The journals of the seed bring their numbers along. This is the number of the first one that is posted afterwards.
create or replace function sandbox_next_journal(next_number bigint) returns void language plpgsql
    security definer set search_path = nexus, pg_temp as
$$
begin
    perform require_sandbox();
    perform setval('journal_no_seq', next_number, false);
end
$$;

revoke execute on function is_sandbox(), require_sandbox(), sandbox_truncate(), sandbox_next_journal(bigint) from public;

-- The server looks for the mark when it starts.
grant execute on function is_sandbox() to nexus_engine;
-- Seeding fills the tables that a real bank gets from its owner, and brings journals with the time of their posting.
grant execute on function sandbox_truncate(), sandbox_next_journal(bigint) to nexus_engine;
grant select, insert on sandbox_seed to nexus_engine;
grant insert on branch, currency, gl_account, txn_code, product, parameter, app_user, biller, merchant, business_day to nexus_engine;
grant insert (posted_at) on journal to nexus_engine;
grant update (password_hash) on app_user to nexus_engine;
