**free
ctl-opt nomain
        datfmt(*iso)
        decedit('0.')
        reqprexp(*require)
        option(*srcstmt: *nodebugio)
        text('Nexus400 end of month');

/include 'qrpgleref/nxbchint.rpgleinc'

exec sql set option commit = *cs, naming = *sql, datfmt = *iso, closqlcsr = *endactgrp;

dcl-proc nxCapitalise export;
  dcl-pi *n ind;
    ctx   likeds(ctx_t) const;
    run   likeds(run_t) const;
    tally likeds(tally_t);
    res   likeds(result_t);
  end-pi;

  dcl-s accountNo varchar(12);

  exec sql declare interestCursor insensitive cursor for
    select a.account_no
      from ACCOUNT a
      join PRODUCT p on p.code = a.product_code
     where p.kind in ('SAVINGS', 'GIRO')
       and a.status <> 'CLOSED'
       and (a.accrued_interest <> 0 or a.accrued_posted <> 0)
     order by a.account_no
     for read only;
  exec sql open interestCursor;
  if not nxSqlOk(sqlstate: sqlcode: 'open interest': res);
    return *off;
  endif;
  dow *on;
    exec sql fetch next from interestCursor into :accountNo;
    if sqlcode < 0 or sqlcode = 100;
      leave;
    endif;
    if not payInterest(ctx: run: accountNo: tally: res);
      return *off;
    endif;
  enddo;
  if not nxSqlOk(sqlstate: sqlcode: 'fetch interest': res);
    return *off;
  endif;
  exec sql close interestCursor;
  return nxSqlOk(sqlstate: sqlcode: 'close interest': res);
end-proc;

// Pays what the ledger already owes. The fraction that it never showed is dropped with the reset.
dcl-proc payInterest;
  dcl-pi *n ind;
    ctx       likeds(ctx_t) const;
    run       likeds(run_t) const;
    accountNo varchar(12) const;
    tally     likeds(tally_t);
    res       likeds(result_t);
  end-pi;

  dcl-ds account likeds(account_t);
  dcl-ds draft likeds(draft_t);
  dcl-s gross like(money_t);
  dcl-s tax like(money_t);
  dcl-s journalNo int(20);

  if not nxLoadAccount(accountNo: '': account: res);
    return *off;
  endif;
  gross = account.accruedPosted;
  if not nxBatchTax(gross: account.currency: account.ledger: tax: res);
    return *off;
  endif;

  nxDraftOpen(draft: 'INC': NX_CENTRAL: '');
  nxDraftGl(draft: account.branchCode: NX_GL_PAYABLE: account.currency: NX_DEBIT: gross);
  nxDraftAccount(draft: account: NX_CREDIT: gross);
  nxDraftAccount(draft: account: NX_DEBIT: tax);
  nxDraftGl(draft: account.branchCode: NX_GL_TAX: account.currency: NX_CREDIT: tax);
  journalNo = nxPost(ctx: draft: res);
  if res.errorSymbol <> '' or res.retry;
    return *off;
  endif;

  exec sql
    insert into INTEREST_CAPITALISATION (account_no, period_end, gross, tax, journal_no)
    values (:accountNo, :run.businessDate, :gross, :tax, nullif(:journalNo, 0));
  if not nxSqlOk(sqlstate: sqlcode: 'insert capitalisation': res)
     or not nxResetAccrual(accountNo: res);
    return *off;
  endif;
  countItem(journalNo: tally);
  return *on;
end-proc;

dcl-proc nxMonthlyFee export;
  dcl-pi *n ind;
    ctx   likeds(ctx_t) const;
    run   likeds(run_t) const;
    tally likeds(tally_t);
    res   likeds(result_t);
  end-pi;

  dcl-s accountNo varchar(12);
  dcl-s monthlyFee like(money_t);

  exec sql declare feeCursor insensitive cursor for
    select a.account_no, p.monthly_fee
      from ACCOUNT a
      join PRODUCT p on p.code = a.product_code
     where p.kind in ('SAVINGS', 'GIRO')
       and p.monthly_fee > 0
       and a.status = 'ACTIVE'
     order by a.account_no
     for read only;
  exec sql open feeCursor;
  if not nxSqlOk(sqlstate: sqlcode: 'open fees': res);
    return *off;
  endif;
  dow *on;
    exec sql fetch next from feeCursor into :accountNo, :monthlyFee;
    if sqlcode < 0 or sqlcode = 100;
      leave;
    endif;
    if not chargeFee(ctx: run: accountNo: monthlyFee: tally: res);
      return *off;
    endif;
  enddo;
  if not nxSqlOk(sqlstate: sqlcode: 'fetch fees': res);
    return *off;
  endif;
  exec sql close feeCursor;
  return nxSqlOk(sqlstate: sqlcode: 'close fees': res);
end-proc;

// The fee never takes more than what is available.
dcl-proc chargeFee;
  dcl-pi *n ind;
    ctx        likeds(ctx_t) const;
    run        likeds(run_t) const;
    accountNo  varchar(12) const;
    monthlyFee like(money_t) const;
    tally      likeds(tally_t);
    res        likeds(result_t);
  end-pi;

  dcl-ds account likeds(account_t);
  dcl-ds draft likeds(draft_t);
  dcl-s fee like(money_t);
  dcl-s journalNo int(20);

  if not nxLoadAccount(accountNo: '': account: res);
    return *off;
  endif;
  fee = %min(monthlyFee: %max(account.available: 0));

  nxDraftOpen(draft: 'FEE': NX_CENTRAL: '');
  nxDraftAccount(draft: account: NX_DEBIT: fee);
  nxDraftGl(draft: account.branchCode: NX_GL_FEE: account.currency: NX_CREDIT: fee);
  journalNo = nxPost(ctx: draft: res);
  if res.errorSymbol <> '' or res.retry;
    return *off;
  endif;

  exec sql
    insert into MONTHLY_FEE (account_no, period_end, amount, journal_no)
    values (:accountNo, :run.businessDate, :fee, nullif(:journalNo, 0));
  if not nxSqlOk(sqlstate: sqlcode: 'insert monthly fee': res);
    return *off;
  endif;
  countItem(journalNo: tally);
  return *on;
end-proc;

dcl-proc countItem;
  dcl-pi *n;
    journalNo int(20) const;
    tally     likeds(tally_t);
  end-pi;

  tally.items += 1;
  if journalNo > 0;
    tally.journals += 1;
  endif;
end-proc;
