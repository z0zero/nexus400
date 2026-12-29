-- Values that earlier versions stored in another form than the contract gives them now.

-- A closing balance of zero is not kept.
delete from gl_snapshot where closing_balance = 0;
alter table gl_snapshot add constraint gl_snapshot_not_zero check (closing_balance <> 0);

-- A cash difference points to the journal that posted it, not to the till.
update exception_item e set source_ref = j.reference
from journal j
where e.type = 'CASH_DIFFERENCE' and j.till_id = e.source_ref and j.txn_code = 'TIC';

-- The resolution of an order closes its exception without a note.
update exception_item set resolution_note = null where resolution_note = 'Closed by the resolution of the order';

-- Parameters are written as their type says, however somebody entered them.
update parameter
set parameter_value = case parameter_type
    when 'RATE' then parameter_value::numeric(9, 6)::text
    when 'MONEY_IDR' then parameter_value::numeric(19, 2)::text
    else parameter_value::integer::text end;
