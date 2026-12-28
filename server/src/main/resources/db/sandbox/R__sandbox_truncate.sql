-- Sandbox only: this script is applied when the sandbox is enabled and is absent from any other installation.

-- Remembers where the seed ended, so that everything posted since can be told apart from it.
create table if not exists sandbox_seed (
    id              smallint primary key default 1 check (id = 1),
    name            varchar(20) not null,
    last_journal_no bigint      not null,
    seeded_at       timestamptz not null default clock_timestamp()
);

-- Replacing the whole bank is the single sanctioned exception to append-only tables. It needs ownership of the tables and works
-- in one transaction, so no other session can ever see the triggers disabled. Seeding afterwards runs with every trigger and
-- constraint active.
create or replace function sandbox_truncate() returns void language plpgsql as
$$
begin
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
