**free
ctl-opt nomain
        datfmt(*iso)
        decedit('0.')
        reqprexp(*require)
        option(*srcstmt: *nodebugio)
        text('Nexus400 reconciliation');

/include 'qrpgleref/nxops.rpgleinc'

dcl-c CHECK_COUNT 8;

exec sql set option commit = *cs, naming = *sql, datfmt = *iso, closqlcsr = *endactgrp;

dcl-proc nxReconcile export;
  dcl-pi *n;
    ctx     likeds(ctx_t);
    payload likeds(payload_t) const;
    res     likeds(result_t);
  end-pi;

  dcl-s reconId like(id_t);
  dcl-s passed ind;

  if nxRunRecon(ctx: reconId: passed: res)
     and listChecks(reconId: res);
    res.status = NX_COMPLETED;
  endif;
end-proc;

dcl-proc nxRunRecon export;
  dcl-pi *n ind;
    ctx     likeds(ctx_t) const;
    reconId like(id_t);
    passed  ind;
    res     likeds(result_t);
  end-pi;

  dcl-s checkCode varchar(20) dim(CHECK_COUNT);
  dcl-s difference like(money_t) dim(CHECK_COUNT);
  dcl-s businessDate date(*iso);
  dcl-s runAt timestamp;
  dcl-s overall varchar(4);
  dcl-s index int(10);

  // No isolation level of Db2 for i gives a snapshot across tables. The exclusive lock keeps
  // financial commands out while the checks read. They wait until commit, so the ledger is read
  // only once.
  exec sql
    select business_date
      into :businessDate
      from BUSINESS_DAY
     where id = 1
      with rs use and keep exclusive locks;
  if not nxSqlOk(sqlstate: sqlcode: 'lock day for reconciliation': res);
    return *off;
  endif;
  if sqlcode = 100;
    nxFail(res: NXE_INTERNAL_ERROR: '': 'No business day is set.');
    return *off;
  endif;

  checkCode(1) = 'TRIAL_BALANCE';
  checkCode(2) = 'INTERBRANCH';
  checkCode(3) = 'SUBLEDGER';
  checkCode(4) = 'TILL';
  checkCode(5) = 'INTEREST_PAYABLE';
  checkCode(6) = 'LOAN_INTEREST';
  checkCode(7) = 'CLEARING';
  checkCode(8) = 'SUSPENSE';
  if not sumLedger(res);
    return *off;
  endif;
  passed = *on;
  for index = 1 to CHECK_COUNT;
    difference(index) = measure(checkCode(index): res);
    if res.errorSymbol <> '' or res.retry;
      return *off;
    endif;
    passed = passed and difference(index) = 0;
  endfor;
  if not clearLedger(res);
    return *off;
  endif;

  reconId = nxNextId('RC': res);
  if reconId = '';
    return *off;
  endif;
  overall = 'FAIL';
  if passed;
    overall = 'PASS';
  endif;
  runAt = nxNow();
  exec sql
    insert into RECON_RUN (recon_id, business_date, run_at, triggered_by, overall_result)
    values (:reconId, :businessDate, :runAt, :ctx.userId, :overall);
  if not nxSqlOk(sqlstate: sqlcode: 'insert reconciliation run': res);
    return *off;
  endif;
  for index = 1 to CHECK_COUNT;
    if not storeCheck(businessDate: reconId: index: checkCode(index): difference(index): res);
      return *off;
    endif;
  endfor;
  return *on;
end-proc;

// Fills the work table with one row per branch, GL and currency. It is empty outside a
// reconciliation, and the lock of the day allows only one at a time.
dcl-proc sumLedger;
  dcl-pi *n ind;
    res likeds(result_t);
  end-pi;

  exec sql
    insert into RECON_LEDGER (branch_code, gl_code, currency, net_debit)
    select branch_code, gl_code, currency,
           sum(case dr_cr when 'D' then amount else - amount end)
      from JOURNAL_LINE
     group by branch_code, gl_code, currency;
  return nxSqlOk(sqlstate: sqlcode: 'sum the ledger': res);
end-proc;

dcl-proc clearLedger;
  dcl-pi *n ind;
    res likeds(result_t);
  end-pi;

  exec sql delete from RECON_LEDGER;
  return nxSqlOk(sqlstate: sqlcode: 'clear the ledger sums': res);
end-proc;

dcl-proc storeCheck;
  dcl-pi *n ind;
    businessDate date(*iso) const;
    reconId      like(id_t) const;
    checkNo      int(10) const;
    checkCode    varchar(20) const;
    difference   like(money_t) const;
    res          likeds(result_t);
  end-pi;

  dcl-ds finding likeds(exception_t) inz(*likeds);
  dcl-s outcome varchar(4) inz('PASS');

  if difference <> 0;
    outcome = 'FAIL';
  endif;
  exec sql
    insert into RECON_CHECK (recon_id, check_no, check_code, check_result, difference)
    values (:reconId, :checkNo, :checkCode, :outcome, :difference);
  if not nxSqlOk(sqlstate: sqlcode: 'insert reconciliation check': res);
    return *off;
  endif;
  if difference = 0;
    return *on;
  endif;

  finding.exceptionType = checkCode;
  finding.businessDate = businessDate;
  finding.amount = difference;
  finding.currency = NX_IDR;
  finding.sourceRef = reconId;
  finding.detail = 'Reconciliation difference ' + nxMoneyText(difference) + '.';
  finding.uniqueMarker = 'RECON:' + checkCode + ':' + %char(businessDate: *iso);
  return (nxOpenException(finding: res) <> '');
end-proc;

// Sum of the absolute differences of one check over its groups. Each statement adds the ledger as
// net debits and the other side with the opposite sign, so a group that agrees gives zero, also
// when one side has no row.
dcl-proc measure;
  dcl-pi *n like(money_t);
    checkCode varchar(20) const;
    res       likeds(result_t);
  end-pi;

  dcl-s total like(money_t);

  select;
    when checkCode = 'TRIAL_BALANCE';
      exec sql
        select coalesce(sum(abs(net)), 0)
          into :total
          from (select sum(net_debit) as net
                  from RECON_LEDGER
                 group by branch_code, currency) as grouped;

    when checkCode = 'INTERBRANCH';
      exec sql
        select coalesce(sum(abs(net)), 0)
          into :total
          from (select sum(net_debit) as net
                  from RECON_LEDGER
                 where gl_code = '1900'
                 group by currency) as grouped;

    when checkCode = 'SUBLEDGER';
      exec sql
        select coalesce(sum(abs(net)), 0)
          into :total
          from (select sum(amount) as net
                  from (select branch_code, gl_code, currency, net_debit as amount
                          from RECON_LEDGER
                         where gl_code in (select control_gl from PRODUCT)
                        union all
                        select a.branch_code, a.control_gl, a.currency,
                               case g.gl_class when 'ASSET' then - a.ledger_balance
                                               else a.ledger_balance end
                          from ACCOUNT a
                          join GL_ACCOUNT g on g.code = a.control_gl) as entry
                 group by branch_code, gl_code, currency) as grouped;

    when checkCode = 'TILL';
      exec sql
        select coalesce(sum(abs(net)), 0)
          into :total
          from (select sum(amount) as net
                  from (select branch_code, currency, net_debit as amount
                          from RECON_LEDGER
                         where gl_code = '1020'
                        union all
                        select branch_code, currency, - (opening_amount + cash_in - cash_out)
                          from TILL
                         where status = 'OPEN') as entry
                 group by branch_code, currency) as grouped;

    when checkCode = 'INTEREST_PAYABLE';
      exec sql
        select coalesce(sum(abs(net)), 0)
          into :total
          from (select sum(amount) as net
                  from (select branch_code, currency, net_debit as amount
                          from RECON_LEDGER
                         where gl_code = '2100'
                        union all
                        select branch_code, currency, accrued_posted
                          from ACCOUNT) as entry
                 group by branch_code, currency) as grouped;

    when checkCode = 'LOAN_INTEREST';
      exec sql
        select coalesce(sum(abs(net)), 0)
          into :total
          from (select sum(amount) as net
                  from (select branch_code, currency, net_debit as amount
                          from RECON_LEDGER
                         where gl_code = '1210'
                        union all
                        select a.branch_code, a.currency, - i.interest
                          from LOAN_INSTALMENT i
                          join ACCOUNT a on a.account_no = i.account_no
                         where i.status = 'DUE') as entry
                 group by branch_code, currency) as grouped;

    when checkCode = 'CLEARING';
      exec sql
        select abs(coalesce(sum(amount), 0))
          into :total
          from (select net_debit as amount
                  from RECON_LEDGER
                 where gl_code = '2310'
                union all
                select amount
                  from PAYMENT_ORDER
                 where status in ('SENT', 'IN_DOUBT')) as entry;

    when checkCode = 'SUSPENSE';
      exec sql
        select abs(coalesce(sum(amount), 0))
          into :total
          from (select net_debit as amount
                  from RECON_LEDGER
                 where gl_code = '2300'
                union all
                select amount
                  from SUSPENSE_ITEM
                 where status = 'OPEN') as entry;
  endsl;
  if not nxSqlOk(sqlstate: sqlcode: 'measure ' + checkCode: res);
    return 0;
  endif;
  return total;
end-proc;

dcl-proc listChecks;
  dcl-pi *n ind;
    reconId like(id_t) const;
    res     likeds(result_t);
  end-pi;

  dcl-s checkCode varchar(20);
  dcl-s outcome varchar(4);
  dcl-s difference like(money_t);
  dcl-s separator varchar(1);

  exec sql declare checkCursor cursor for
    select check_code, check_result, difference
      from RECON_CHECK
     where recon_id = :reconId
     order by check_no;
  exec sql open checkCursor;
  if not nxSqlOk(sqlstate: sqlcode: 'open checks': res);
    return *off;
  endif;
  res.detail = '"checks":[';
  dow *on;
    exec sql fetch next from checkCursor into :checkCode, :outcome, :difference;
    if not nxRowRead(sqlcode);
      leave;
    endif;
    res.detail += separator + '{"check":"' + checkCode + '","result":"' + outcome
                + '","difference":"' + nxMoneyText(difference) + '"}';
    separator = ',';
  enddo;
  if not nxSqlOk(sqlstate: sqlcode: 'fetch checks': res);
    return *off;
  endif;
  exec sql close checkCursor;
  res.detail += ']';
  return *on;
end-proc;
