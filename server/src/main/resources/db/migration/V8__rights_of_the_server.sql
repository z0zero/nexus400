-- What the running server may do. Its login is a member of nexus_engine and gets nothing but this. The role that applies the
-- migrations owns every object, so it is the only one that could change the schema or switch off a trigger.
-- A new table needs a decision here. PrivilegesIT fails until there is one.
do
$$
begin
    if not exists (select from pg_roles where rolname = 'nexus_engine') then
        raise exception 'role nexus_engine does not exist' using hint = 'An administrator has to run deploy/postgres/10-roles.sh first.';
    end if;
    -- Names in a function are looked up among the temporary tables first. One called journal_line would make every journal balance.
    execute format('revoke temporary on database %I from public', current_database());
end
$$;

revoke execute on all functions in schema nexus from public;

grant usage on schema nexus to nexus_engine;
grant select on all tables in schema nexus to nexus_engine;
grant execute on function bank_time(timestamptz) to nexus_engine;
grant usage on sequence account_hold_seq, approval_seq, batch_run_seq, exception_item_seq, journal_no_seq, payment_order_seq,
    recon_run_seq, risk_flag_seq, suspense_item_seq, till_seq to nexus_engine;

grant insert on account, account_hold, approval, batch_run, batch_step, channel_usage, customer, exception_item, fx_rate, gl_snapshot,
    idempotency_record, interest_accrual, interest_capitalisation, journal_line, loan, loan_instalment, monthly_fee, number_series,
    payment_order, recon_check, recon_run, risk_flag, suspense_item, term_deposit, term_deposit_cycle, till, virtual_account,
    year_end_close to nexus_engine;

-- The database alone says when a record was written and which transaction may add lines to a journal.
grant insert (journal_no, txn_code, business_date, value_date, origin_branch, channel, maker, checker, narrative, request_key,
    approval_id, correlation_id, reversal_of, till_id, amount, currency, line_count) on journal to nexus_engine;
grant insert (business_date, user_id, role_code, branch_code, channel, operation, request_key, outcome, replayed, error_code, reference,
    approval_id, correlation_id, payload_digest, execution_ms) on audit_log to nexus_engine;
grant insert (business_date, record_count, first_audit_no, last_audit_no, digest, previous_digest) on audit_seal to nexus_engine;

grant update (ledger_balance, accrued_interest, accrued_posted, status, restriction, last_customer_txn_on, reactivated_on, closed_on)
    on account to nexus_engine;
grant update (status, released_at, released_by) on account_hold to nexus_engine;
grant update (status, checker, decided_at, decision_reason, reference) on approval to nexus_engine;
grant update (status, attempt_count, completed_at, error_detail) on batch_run to nexus_engine;
grant update (status, attempt_count, item_count, journal_count, started_at, completed_at, error_detail) on batch_step to nexus_engine;
-- The end of day locks the whole table. PostgreSQL allows that only to somebody who may update all of it.
grant update on business_day to nexus_engine;
grant update (amount) on channel_usage to nexus_engine;
grant update (name, email, phone, risk_rating, status) on customer to nexus_engine;
grant update (status, resolution_note, resolved_at, resolved_by) on exception_item to nexus_engine;
grant update (buy_rate, mid_rate, sell_rate) on fx_rate to nexus_engine;
grant update (result) on idempotency_record to nexus_engine;
grant update (status) on loan to nexus_engine;
grant update (status, recognised_on, penalty, paid_on, paid_journal_no) on loan_instalment to nexus_engine;
grant update (last_number) on number_series to nexus_engine;
grant update (parameter_value, updated_at, updated_by) on parameter to nexus_engine;
grant update (status, adapter_message, settlement_journal_no, resolved_at) on payment_order to nexus_engine;
grant update (status, disposition_note, disposed_at, disposed_by) on risk_flag to nexus_engine;
grant update (status, resolution_journal_no, resolved_at) on suspense_item to nexus_engine;
grant update (principal, rate, term_months, start_date, maturity_date, instruction, status, rollover_count) on term_deposit
    to nexus_engine;
grant update (cash_in, cash_out, status, closed_at, closed_by, counted_amount) on till to nexus_engine;
grant update (status) on virtual_account to nexus_engine;

-- The seal needs a lock that stops writers. Whoever may only insert cannot take it.
create function block_audit_log() returns void language plpgsql security definer set search_path = nexus, pg_temp as
$$
begin
    lock table audit_log in share row exclusive mode;
end
$$;

-- The engine deletes nothing except a run whose very first step refused to start.
create function discard_batch_run(refused_run varchar) returns void language plpgsql security definer set search_path = nexus, pg_temp as
$$
begin
    if exists (select from batch_run where run_id = refused_run and (status <> 'RUNNING' or attempt_count > 1))
            or exists (select from batch_step where run_id = refused_run and status = 'COMPLETED') then
        raise exception 'batch run % has a history', refused_run using errcode = 'restrict_violation';
    end if;
    delete from batch_step where run_id = refused_run;
    delete from batch_run where run_id = refused_run;
end
$$;

revoke execute on function block_audit_log(), discard_batch_run(varchar) from public;
grant execute on function block_audit_log(), discard_batch_run(varchar) to nexus_engine;
