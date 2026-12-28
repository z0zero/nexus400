**free
ctl-opt nomain
        datfmt(*iso)
        decedit('0.')
        reqprexp(*require)
        option(*srcstmt: *nodebugio)
        text('Nexus400 end of day');

/include 'qrpgleref/nxbchint.rpgleinc'

exec sql set option commit = *cs, naming = *sql, datfmt = *iso, closqlcsr = *endactgrp;

// The day moves first. That waits for the last commands of the open day, so no till can be opened
// and no order can be sent after the checks below.
dcl-proc nxEodPrecheck export;
  dcl-pi *n ind;
    ctx   likeds(ctx_t) const;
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
  return sweepOrders(ctx: tally: res);
end-proc;

// An order that is still without an answer of the rail becomes doubtful, and a person resolves it.
// The cursor only names candidates. What happens to a row is decided after it is locked, here and
// in the steps below.
dcl-proc sweepOrders;
  dcl-pi *n ind;
    ctx   likeds(ctx_t) const;
    tally likeds(tally_t);
    res   likeds(result_t);
  end-pi;

  dcl-s orderId like(id_t);
  dcl-s doubted ind;

  exec sql declare sentCursor insensitive cursor for
    select order_id
      from PAYMENT_ORDER
     where status = 'SENT'
     order by order_id
     for read only;
  exec sql open sentCursor;
  if not nxSqlOk(sqlstate: sqlcode: 'open sent orders': res);
    return *off;
  endif;
  dow *on;
    exec sql fetch next from sentCursor into :orderId;
    if not nxRowRead(sqlcode);
      leave;
    endif;
    if not nxDoubtOrder(ctx: orderId: doubted: res);
      return *off;
    endif;
    if doubted;
      tally.items += 1;
    endif;
  enddo;
  if not nxSqlOk(sqlstate: sqlcode: 'fetch sent orders': res);
    return *off;
  endif;
  exec sql close sentCursor;
  return nxSqlOk(sqlstate: sqlcode: 'close sent orders': res);
end-proc;

// A request for a service operation can still be decided while the day closes.
dcl-proc nxExpireApprovals export;
  dcl-pi *n ind;
    tally likeds(tally_t);
    res   likeds(result_t);
  end-pi;

  dcl-s approvalId like(id_t);
  dcl-s expired ind;

  exec sql declare pendingCursor insensitive cursor for
    select approval_id
      from APPROVAL
     where status = 'PENDING'
     order by approval_id
     for read only;
  exec sql open pendingCursor;
  if not nxSqlOk(sqlstate: sqlcode: 'open approvals': res);
    return *off;
  endif;
  dow *on;
    exec sql fetch next from pendingCursor into :approvalId;
    if not nxRowRead(sqlcode);
      leave;
    endif;
    if not nxExpireApproval(approvalId: expired: res);
      return *off;
    endif;
    if expired;
      tally.items += 1;
    endif;
  enddo;
  if not nxSqlOk(sqlstate: sqlcode: 'fetch approvals': res);
    return *off;
  endif;
  exec sql close pendingCursor;
  return nxSqlOk(sqlstate: sqlcode: 'close approvals': res);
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
    if not nxRowRead(sqlcode);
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

dcl-proc nxDormancy export;
  dcl-pi *n ind;
    run   likeds(run_t) const;
    tally likeds(tally_t);
    res   likeds(result_t);
  end-pi;

  dcl-s accountNo varchar(12);

  exec sql declare idleCursor insensitive cursor for
    select a.account_no
      from ACCOUNT a
      join PRODUCT p on p.code = a.product_code
     where p.kind in ('SAVINGS', 'GIRO')
       and a.status in ('ACTIVE', 'INACTIVE')
       and days(date(:run.businessDate)) - days(a.last_customer_txn_on) + 1
           > case a.status when 'ACTIVE' then p.inactive_after_days
                           else p.dormant_after_days end
     order by a.account_no
     for read only;
  exec sql open idleCursor;
  if not nxSqlOk(sqlstate: sqlcode: 'open idle accounts': res);
    return *off;
  endif;
  dow *on;
    exec sql fetch next from idleCursor into :accountNo;
    if not nxRowRead(sqlcode);
      leave;
    endif;
    if not ageAccount(run: accountNo: tally: res);
      return *off;
    endif;
  enddo;
  if not nxSqlOk(sqlstate: sqlcode: 'fetch idle accounts': res);
    return *off;
  endif;
  exec sql close idleCursor;
  return nxSqlOk(sqlstate: sqlcode: 'close idle accounts': res);
end-proc;

// The date of the last customer transaction is day 1.
dcl-proc ageAccount;
  dcl-pi *n ind;
    run       likeds(run_t) const;
    accountNo varchar(12) const;
    tally     likeds(tally_t);
    res       likeds(result_t);
  end-pi;

  dcl-s status varchar(8);
  dcl-s newStatus varchar(8);

  if not nxLockAccounts(accountNo: '': res);
    return *off;
  endif;
  exec sql
    select a.status,
           case when days(date(:run.businessDate)) - days(a.last_customer_txn_on) + 1
                     > p.dormant_after_days then 'DORMANT'
                when days(date(:run.businessDate)) - days(a.last_customer_txn_on) + 1
                     > p.inactive_after_days then 'INACTIVE'
                else a.status end
      into :status, :newStatus
      from ACCOUNT a
      join PRODUCT p on p.code = a.product_code
     where a.account_no = :accountNo;
  if not nxSqlOk(sqlstate: sqlcode: 'read idle account': res);
    return *off;
  endif;
  if sqlcode = 100 or newStatus = status or (status <> 'ACTIVE' and status <> 'INACTIVE');
    return *on;
  endif;
  exec sql
    update ACCOUNT
       set status = :newStatus
     where account_no = :accountNo;
  if not nxSqlOk(sqlstate: sqlcode: 'age account': res);
    return *off;
  endif;
  tally.items += 1;
  return *on;
end-proc;
