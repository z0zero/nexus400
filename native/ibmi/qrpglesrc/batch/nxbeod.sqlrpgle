**free
ctl-opt nomain
        datfmt(*iso)
        decedit('0.')
        reqprexp(*require)
        option(*srcstmt: *nodebugio)
        text('Nexus400 end of day');

/include 'qrpgleref/nxbchint.rpgleinc'

dcl-ds order_t qualified template inz;
  orderId varchar(20);
  amount  packed(19: 2);
end-ds;

exec sql set option commit = *cs, naming = *sql, datfmt = *iso, closqlcsr = *endactgrp;

// The day moves first. That waits for the last commands of the open day, so no till can be opened
// and no order can be sent after the checks below.
dcl-proc nxEodPrecheck export;
  dcl-pi *n ind;
    run   likeds(run_t) const;
    tally likeds(tally_t);
    res   likeds(result_t);
  end-pi;

  dcl-s openTills int(10);

  if not nxMoveDay('OPEN': 'CLOSING': res);
    return *off;
  endif;
  exec sql
    select count(*)
      into :openTills
      from TILL
     where status = 'OPEN';
  if not nxSqlOk(sqlstate: sqlcode: 'count open tills': res);
    return *off;
  endif;
  if openTills > 0;
    nxFail(res: NXE_TILLS_STILL_OPEN);
    return *off;
  endif;
  tally.items = 1;
  return sweepOrders(run: tally: res);
end-proc;

// An order that is still without an answer of the rail becomes doubtful, and a person resolves it.
dcl-proc sweepOrders;
  dcl-pi *n ind;
    run   likeds(run_t) const;
    tally likeds(tally_t);
    res   likeds(result_t);
  end-pi;

  dcl-ds order likeds(order_t) inz(*likeds);
  dcl-ds doubt likeds(exception_t) inz(*likeds);

  doubt.exceptionType = 'RAIL_TIMEOUT';
  doubt.businessDate = run.businessDate;
  doubt.branchCode = NX_CENTRAL;
  doubt.currency = NX_IDR;
  doubt.detail = 'No answer from the rail.';

  exec sql declare sentCursor insensitive cursor for
    select order_id, amount
      from PAYMENT_ORDER
     where status = 'SENT'
     order by order_id
     for read only;
  exec sql open sentCursor;
  if not nxSqlOk(sqlstate: sqlcode: 'open sent orders': res);
    return *off;
  endif;
  dow *on;
    exec sql fetch next from sentCursor into :order.orderId, :order.amount;
    if sqlcode < 0 or sqlcode = 100;
      leave;
    endif;
    exec sql
      update PAYMENT_ORDER
         set status = 'IN_DOUBT'
       where order_id = :order.orderId
         and status = 'SENT';
    if not nxSqlOk(sqlstate: sqlcode: 'doubt order': res);
      return *off;
    endif;
    // The answer arrived after the cursor was opened.
    if sqlcode = 100;
      iter;
    endif;
    doubt.amount = order.amount;
    doubt.sourceRef = order.orderId;
    doubt.uniqueMarker = 'RAIL_TIMEOUT:' + order.orderId;
    if nxOpenException(doubt: res) = '';
      return *off;
    endif;
    tally.items += 1;
  enddo;
  if not nxSqlOk(sqlstate: sqlcode: 'fetch sent orders': res);
    return *off;
  endif;
  exec sql close sentCursor;
  return nxSqlOk(sqlstate: sqlcode: 'close sent orders': res);
end-proc;

dcl-proc nxExpireApprovals export;
  dcl-pi *n ind;
    tally likeds(tally_t);
    res   likeds(result_t);
  end-pi;

  dcl-s decidedAt timestamp;

  decidedAt = nxNow();
  exec sql
    update APPROVAL
       set status = 'EXPIRED',
           decided_at = :decidedAt
     where status = 'PENDING';
  if not nxSqlOk(sqlstate: sqlcode: 'expire approvals': res);
    return *off;
  endif;
  tally.items = sqlerrd(3);
  return *on;
end-proc;

dcl-proc nxLoanAutodebit export;
  dcl-pi *n ind;
    ctx   likeds(ctx_t) const;
    tally likeds(tally_t);
    res   likeds(result_t);
  end-pi;

  dcl-s loanNo varchar(12);
  dcl-s settlementNo varchar(12);

  exec sql declare arrearsCursor insensitive cursor for
    select l.account_no, l.settlement_account_no
      from LOAN l
     where l.status = 'ACTIVE'
       and exists (select 1
                     from LOAN_INSTALMENT i
                    where i.account_no = l.account_no
                      and i.status = 'DUE')
     order by l.account_no
     for read only;
  exec sql open arrearsCursor;
  if not nxSqlOk(sqlstate: sqlcode: 'open due loans': res);
    return *off;
  endif;
  dow *on;
    exec sql fetch next from arrearsCursor into :loanNo, :settlementNo;
    if sqlcode < 0 or sqlcode = 100;
      leave;
    endif;
    if not collectLoan(ctx: loanNo: settlementNo: tally: res);
      return *off;
    endif;
  enddo;
  if not nxSqlOk(sqlstate: sqlcode: 'fetch due loans': res);
    return *off;
  endif;
  exec sql close arrearsCursor;
  return nxSqlOk(sqlstate: sqlcode: 'close due loans': res);
end-proc;

// Collects the due instalments of one loan, oldest first. It stops at the first one that the
// settlement account cannot pay, so a later instalment is never paid before an earlier one.
dcl-proc collectLoan;
  dcl-pi *n ind;
    ctx          likeds(ctx_t) const;
    loanNo       varchar(12) const;
    settlementNo varchar(12) const;
    tally        likeds(tally_t);
    res          likeds(result_t);
  end-pi;

  dcl-ds account likeds(account_t);
  dcl-ds source likeds(account_t);
  dcl-ds loan likeds(loan_t);
  dcl-s index int(10);

  if not nxLockAccounts(loanNo: settlementNo: res)
     or not nxLoadAccount(loanNo: '': account: res)
     or not nxLoadLoan(ctx: loanNo: '': loan: res);
    return *off;
  endif;
  for index = 1 to loan.dueCount;
    // Read again for every instalment, because the one before has changed the balance.
    if not nxLoadAccount(settlementNo: '': source: res);
      return *off;
    endif;
    if source.status <> 'ACTIVE' or source.restriction = 'DEBIT' or source.restriction = 'ALL'
       or source.available < loan.due(index).total;
      leave;
    endif;
    if not nxCollectInstalment(ctx: account: source: loan.due(index): NX_CENTRAL: res);
      return *off;
    endif;
    tally.items += 1;
    tally.journals += 1;
  endfor;
  return *on;
end-proc;

// The longer absence first, so that one pass never moves an account twice.
dcl-proc nxDormancy export;
  dcl-pi *n ind;
    run   likeds(run_t) const;
    tally likeds(tally_t);
    res   likeds(result_t);
  end-pi;

  return ageAccounts(run: 'DORMANT': tally: res)
         and ageAccounts(run: 'INACTIVE': tally: res);
end-proc;

// The date of the last customer transaction is day 1.
dcl-proc ageAccounts;
  dcl-pi *n ind;
    run       likeds(run_t) const;
    newStatus varchar(8) const;
    tally     likeds(tally_t);
    res       likeds(result_t);
  end-pi;

  exec sql
    update ACCOUNT a
       set status = :newStatus
     where a.status in ('ACTIVE', 'INACTIVE')
       and a.status <> :newStatus
       and exists (select 1
                     from PRODUCT p
                    where p.code = a.product_code
                      and p.kind in ('SAVINGS', 'GIRO')
                      and days(date(:run.businessDate)) - days(a.last_customer_txn_on) + 1
                          > case cast(:newStatus as varchar(8))
                              when 'DORMANT' then p.dormant_after_days
                              else p.inactive_after_days
                            end);
  if not nxSqlOk(sqlstate: sqlcode: 'age accounts': res);
    return *off;
  endif;
  tally.items += sqlerrd(3);
  return *on;
end-proc;
