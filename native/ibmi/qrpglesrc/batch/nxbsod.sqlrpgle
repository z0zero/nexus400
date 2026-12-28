**free
ctl-opt nomain
        datfmt(*iso)
        decedit('0.')
        reqprexp(*require)
        option(*srcstmt: *nodebugio)
        text('Nexus400 start of day');

/include 'qrpgleref/nxbchint.rpgleinc'

// Terms of a deposit that has matured, with those of its product for the next cycle.
dcl-ds matured_t qualified template inz;
  accountNo    varchar(12);
  linkedNo     varchar(12);
  principal    packed(19: 2);
  maturityDate date(*iso);
  instruction  varchar(18);
  rate         packed(9: 6);
  termMonths   int(10);
end-ds;

dcl-ds dueInstalment_t qualified template inz;
  accountNo  varchar(12);
  number     int(10);
  interest   packed(19: 2);
  branchCode varchar(3);
end-ds;

exec sql set option commit = *cs, naming = *sql, datfmt = *iso, closqlcsr = *endactgrp;

dcl-proc nxRollDate export;
  dcl-pi *n ind;
    run   likeds(run_t) const;
    tally likeds(tally_t);
    res   likeds(result_t);
  end-pi;

  exec sql
    update BUSINESS_DAY
       set previous_date = business_date,
           business_date = :run.businessDate,
           day_state = 'OPENING'
     where id = 1
       and day_state = 'CLOSED';
  if not nxSqlOk(sqlstate: sqlcode: 'roll business date': res);
    return *off;
  endif;
  if sqlcode = 100;
    nxFail(res: NXE_INTERNAL_ERROR: '': 'The day is not CLOSED.');
    return *off;
  endif;
  tally.items = 1;
  return *on;
end-proc;

// The cursor is a copy, so a deposit whose next cycle has ended as well waits for the next day.
dcl-proc nxMatureDeposits export;
  dcl-pi *n ind;
    ctx   likeds(ctx_t) const;
    run   likeds(run_t) const;
    tally likeds(tally_t);
    res   likeds(result_t);
  end-pi;

  dcl-s accountNo varchar(12);
  dcl-s linkedNo varchar(12);

  exec sql declare maturedCursor insensitive cursor for
    select account_no, linked_account_no
      from TERM_DEPOSIT
     where status = 'ACTIVE'
       and maturity_date <= :run.businessDate
     order by account_no
     for read only;
  exec sql open maturedCursor;
  if not nxSqlOk(sqlstate: sqlcode: 'open matured deposits': res);
    return *off;
  endif;
  dow *on;
    exec sql fetch next from maturedCursor into :accountNo, :linkedNo;
    if sqlcode < 0 or sqlcode = 100;
      leave;
    endif;
    if not mature(ctx: run: accountNo: linkedNo: tally: res);
      return *off;
    endif;
  enddo;
  if not nxSqlOk(sqlstate: sqlcode: 'fetch matured deposits': res);
    return *off;
  endif;
  exec sql close maturedCursor;
  return nxSqlOk(sqlstate: sqlcode: 'close matured deposits': res);
end-proc;

dcl-proc mature;
  dcl-pi *n ind;
    ctx       likeds(ctx_t) const;
    run       likeds(run_t) const;
    accountNo varchar(12) const;
    linkedNo  varchar(12) const;
    tally     likeds(tally_t);
    res       likeds(result_t);
  end-pi;

  dcl-ds account likeds(account_t);
  dcl-ds linked likeds(account_t);
  dcl-ds target likeds(account_t);
  dcl-ds matured likeds(matured_t);
  dcl-ds draft likeds(draft_t);
  dcl-s gross like(money_t);
  dcl-s tax like(money_t);
  dcl-s journalNo int(20);

  if not nxLockAccounts(accountNo: linkedNo: res)
     or not nxLoadAccount(accountNo: '': account: res)
     or not nxLoadAccount(linkedNo: '': linked: res)
     or not readMatured(accountNo: matured: res);
    return *off;
  endif;
  gross = account.accruedPosted;
  if not nxBatchTax(gross: account.currency: matured.principal: tax: res);
    return *off;
  endif;

  target = linked;
  if matured.instruction = 'ROLLOVER_ALL';
    target = account;
  endif;
  nxDraftOpen(draft: 'TDM': NX_CENTRAL: '');
  nxDraftGl(draft: account.branchCode: NX_GL_PAYABLE: account.currency: NX_DEBIT: gross);
  nxDraftAccount(draft: target: NX_CREDIT: gross);
  nxDraftAccount(draft: target: NX_DEBIT: tax);
  nxDraftGl(draft: account.branchCode: NX_GL_TAX: account.currency: NX_CREDIT: tax);
  if matured.instruction = 'PAYOUT';
    nxDraftAccount(draft: account: NX_DEBIT: matured.principal);
    nxDraftAccount(draft: linked: NX_CREDIT: matured.principal);
  endif;
  journalNo = nxPost(ctx: draft: res);
  if res.errorSymbol <> '' or res.retry;
    return *off;
  endif;

  exec sql
    insert into TERM_DEPOSIT_CYCLE
           (account_no, maturity_date, processed_on, instruction, gross, tax, journal_no)
    values (:accountNo, :matured.maturityDate, :run.businessDate, :matured.instruction, :gross,
            :tax, nullif(:journalNo, 0));
  if not nxSqlOk(sqlstate: sqlcode: 'insert deposit cycle': res);
    return *off;
  endif;
  tally.items += 1;
  if journalNo > 0;
    tally.journals += 1;
  endif;

  if matured.instruction = 'PAYOUT';
    return payOut(ctx: accountNo: res);
  endif;
  if matured.instruction = 'ROLLOVER_ALL';
    matured.principal += gross - tax;
  endif;
  return rollOver(matured: res);
end-proc;

// Read after the account lock, which also protects the deposit.
dcl-proc readMatured;
  dcl-pi *n ind;
    accountNo varchar(12) const;
    matured   likeds(matured_t);
    res       likeds(result_t);
  end-pi;

  dcl-ds found likeds(matured_t) inz(*likeds);

  exec sql
    select d.account_no, d.linked_account_no, d.principal, d.maturity_date, d.instruction,
           coalesce(p.rate, 0), coalesce(p.term_months, 0)
      into :found
      from TERM_DEPOSIT d
      join ACCOUNT a on a.account_no = d.account_no
      join PRODUCT p on p.code = a.product_code
     where d.account_no = :accountNo;
  if not nxSqlOk(sqlstate: sqlcode: 'read matured deposit': res);
    return *off;
  endif;
  if sqlcode = 100;
    nxFail(res: NXE_INTERNAL_ERROR: '': 'The matured deposit is gone.');
    return *off;
  endif;
  matured = found;
  return *on;
end-proc;

dcl-proc payOut;
  dcl-pi *n ind;
    ctx       likeds(ctx_t) const;
    accountNo varchar(12) const;
    res       likeds(result_t);
  end-pi;

  exec sql
    update TERM_DEPOSIT
       set status = 'MATURED'
     where account_no = :accountNo;
  return nxSqlOk(sqlstate: sqlcode: 'end deposit': res)
         and nxCloseAccount(ctx: accountNo: res);
end-proc;

// The next cycle starts on the maturity date with the terms that the product has now.
dcl-proc rollOver;
  dcl-pi *n ind;
    matured likeds(matured_t) const;
    res     likeds(result_t);
  end-pi;

  dcl-s nextMaturity date(*iso);

  nextMaturity = nxAddMonths(matured.maturityDate: matured.termMonths);
  exec sql
    update TERM_DEPOSIT
       set principal = :matured.principal,
           rate = :matured.rate,
           term_months = :matured.termMonths,
           start_date = :matured.maturityDate,
           maturity_date = :nextMaturity,
           rollover_count = rollover_count + 1
     where account_no = :matured.accountNo;
  return nxSqlOk(sqlstate: sqlcode: 'roll deposit over': res)
         and nxResetAccrual(matured.accountNo: res);
end-proc;

// Recognises the interest of every instalment that is due. The collection follows at end of day.
dcl-proc nxLoanDue export;
  dcl-pi *n ind;
    ctx   likeds(ctx_t) const;
    run   likeds(run_t) const;
    tally likeds(tally_t);
    res   likeds(result_t);
  end-pi;

  dcl-ds item likeds(dueInstalment_t) inz(*likeds);

  exec sql declare scheduleCursor insensitive cursor for
    select i.account_no, i.instalment_no, i.interest, a.branch_code
      from LOAN_INSTALMENT i
      join ACCOUNT a on a.account_no = i.account_no
     where i.status = 'SCHEDULED'
       and i.due_date <= :run.businessDate
     order by i.account_no, i.instalment_no
     for read only;
  exec sql open scheduleCursor;
  if not nxSqlOk(sqlstate: sqlcode: 'open schedule': res);
    return *off;
  endif;
  dow *on;
    exec sql fetch next from scheduleCursor into :item;
    if sqlcode < 0 or sqlcode = 100;
      leave;
    endif;
    if not recogniseInterest(ctx: run: item: tally: res);
      return *off;
    endif;
  enddo;
  if not nxSqlOk(sqlstate: sqlcode: 'fetch schedule': res);
    return *off;
  endif;
  exec sql close scheduleCursor;
  return nxSqlOk(sqlstate: sqlcode: 'close schedule': res);
end-proc;

dcl-proc recogniseInterest;
  dcl-pi *n ind;
    ctx   likeds(ctx_t) const;
    run   likeds(run_t) const;
    item  likeds(dueInstalment_t) const;
    tally likeds(tally_t);
    res   likeds(result_t);
  end-pi;

  dcl-ds draft likeds(draft_t);

  exec sql
    update LOAN_INSTALMENT
       set status = 'DUE',
           recognised_on = :run.businessDate
     where account_no = :item.accountNo
       and instalment_no = :item.number;
  if not nxSqlOk(sqlstate: sqlcode: 'mark instalment due': res);
    return *off;
  endif;

  nxDraftOpen(draft: 'LNI': NX_CENTRAL: '');
  nxDraftGl(draft: item.branchCode: NX_GL_LOAN_INTEREST: NX_IDR: NX_DEBIT: item.interest);
  nxDraftGl(draft: item.branchCode: NX_GL_LOAN_INCOME: NX_IDR: NX_CREDIT: item.interest);
  if nxPost(ctx: draft: res) > 0;
    tally.journals += 1;
  endif;
  tally.items += 1;
  return res.errorSymbol = '' and not res.retry;
end-proc;
