-- The guards of the books and of the batch history also have to hold when somebody uses the login of the server without the server.

-- Both functions work with the rights of the caller. Without a path of their own they would read a temporary table of the caller
-- instead of the journal.
create or replace function admit_journal_line() returns trigger language plpgsql set search_path = nexus, pg_temp as
$$
declare
    header record;
begin
    select business_date, line_count, posting_xid into header from journal where journal_no = new.journal_no;
    if header.posting_xid is distinct from pg_current_xact_id() then
        raise exception 'journal % is not open for lines', new.journal_no using errcode = 'restrict_violation';
    end if;
    -- A caller can have the journal verified before the commit. All announced lines are there by then, so no other one gets a number.
    if new.line_no > header.line_count then
        raise exception 'journal % has only % lines', new.journal_no, header.line_count using errcode = 'restrict_violation';
    end if;
    new.business_date := header.business_date;
    return new;
end
$$;
alter function verify_journal() set search_path = nexus, pg_temp;

-- The engine may update the columns that discard_batch_run reads. It only ever moves them forward.
create function keep_batch_history() returns trigger language plpgsql as
$$
begin
    raise exception 'batch run % has a history, % of % refused', old.run_id, tg_op, tg_table_name using errcode = 'restrict_violation';
end
$$;
revoke execute on function keep_batch_history() from public;

create trigger batch_step_history before update on batch_step for each row
    when (old.status = 'COMPLETED') execute function keep_batch_history();
create trigger batch_run_history before update on batch_run for each row
    when (old.status = 'COMPLETED' or new.attempt_count < old.attempt_count
        or (old.status = 'FAILED' and new.status = 'RUNNING' and new.attempt_count = old.attempt_count))
    execute function keep_batch_history();
