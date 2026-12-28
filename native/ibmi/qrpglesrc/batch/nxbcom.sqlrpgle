**free
ctl-opt nomain
        datfmt(*iso)
        decedit('0.')
        reqprexp(*require)
        option(*srcstmt: *nodebugio)
        text('Nexus400 shared batch steps');

/include 'qrpgleref/nxbchint.rpgleinc'

exec sql set option commit = *cs, naming = *sql, datfmt = *iso, closqlcsr = *endactgrp;

dcl-proc nxMoveDay export;
  dcl-pi *n ind;
    fromState varchar(7) const;
    toState   varchar(7) const;
    res       likeds(result_t);
  end-pi;

  exec sql
    update BUSINESS_DAY
       set day_state = :toState
     where id = 1
       and day_state = :fromState;
  if not nxSqlOk(sqlstate: sqlcode: 'move business day': res);
    return *off;
  endif;
  if sqlcode = 100;
    nxFail(res: NXE_INTERNAL_ERROR: '': 'The day is not ' + fromState + '.');
    return *off;
  endif;
  return *on;
end-proc;

// The sequence was checked before the run started. This check also covers a resumed run.
dcl-proc nxPeriodPrecheck export;
  dcl-pi *n ind;
    tally likeds(tally_t);
    res   likeds(result_t);
  end-pi;

  dcl-s dayState varchar(7);

  exec sql
    select day_state
      into :dayState
      from BUSINESS_DAY
     where id = 1
      with rs use and keep exclusive locks;
  if not nxSqlOk(sqlstate: sqlcode: 'lock closed day': res);
    return *off;
  endif;
  if sqlcode = 100 or dayState <> 'CLOSED';
    nxFail(res: NXE_BATCH_SEQUENCE: '': 'The day is not CLOSED.');
    return *off;
  endif;
  tally.items = 1;
  return *on;
end-proc;

// A difference opens an exception and does not stop the run, because people have to look into it.
dcl-proc nxReconcileStep export;
  dcl-pi *n ind;
    ctx   likeds(ctx_t) const;
    tally likeds(tally_t);
    res   likeds(result_t);
  end-pi;

  dcl-s reconId like(id_t);
  dcl-s passed ind;

  if not nxRunRecon(ctx: reconId: passed: res);
    return *off;
  endif;
  if not passed;
    nxLog('Reconciliation ' + reconId + ' found a difference');
  endif;
  exec sql
    select count(*)
      into :tally.items
      from RECON_CHECK
     where recon_id = :reconId;
  return nxSqlOk(sqlstate: sqlcode: 'count checks': res);
end-proc;

dcl-proc nxSnapshotStep export;
  dcl-pi *n ind;
    run   likeds(run_t) const;
    tally likeds(tally_t);
    res   likeds(result_t);
  end-pi;

  exec sql
    insert into GL_SNAPSHOT
           (business_date, batch_kind, branch_code, gl_code, currency, net_debit)
    select date(:run.businessDate), cast(:run.kind as varchar(3)), branch_code, gl_code, currency,
           sum(case dr_cr when 'D' then amount else - amount end)
      from JOURNAL_LINE
     group by branch_code, gl_code, currency
    having sum(case dr_cr when 'D' then amount else - amount end) <> 0;
  if not nxSqlOk(sqlstate: sqlcode: 'insert snapshot': res);
    return *off;
  endif;
  tally.items = sqlerrd(3);
  return *on;
end-proc;

dcl-proc nxBatchTax export;
  dcl-pi *n ind;
    gross       like(money_t) const;
    currency    varchar(3) const;
    taxableBase like(money_t) const;
    tax         like(money_t);
    res         likeds(result_t);
  end-pi;

  dcl-s ratePercent like(rate_t);
  dcl-s exemptUpTo like(money_t);

  ratePercent = %dec(nxParameterNumber('tax.interest.ratePercent': res): 9: 6);
  exemptUpTo = %dec(nxParameterNumber('tax.interest.exemptUpTo': res): 19: 2);
  if res.errorSymbol <> '' or res.retry;
    return *off;
  endif;
  tax = nxInterestTax(gross: ratePercent: currency: taxableBase: exemptUpTo);
  return *on;
end-proc;

dcl-proc nxResetAccrual export;
  dcl-pi *n ind;
    accountNo varchar(12) const;
    res       likeds(result_t);
  end-pi;

  exec sql
    update ACCOUNT
       set accrued_interest = 0,
           accrued_posted = 0
     where account_no = :accountNo;
  return nxSqlOk(sqlstate: sqlcode: 'reset accrual': res);
end-proc;
