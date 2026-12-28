**free
ctl-opt nomain
        datfmt(*iso)
        decedit('0.')
        reqprexp(*require)
        option(*srcstmt: *nodebugio)
        text('Nexus400 holds and virtual accounts');

/include 'qrpgleref/nxopsint.rpgleinc'

// Virtual account numbers start with this, then branch and a number of nine digits.
dcl-c VA_PREFIX '88';

exec sql set option commit = *cs, naming = *sql, datfmt = *iso, closqlcsr = *endactgrp;

dcl-proc nxHoldPlace export;
  dcl-pi *n;
    ctx     likeds(ctx_t);
    payload likeds(payload_t) const;
    res     likeds(result_t);
  end-pi;

  dcl-ds account likeds(account_t);
  dcl-s amount like(money_t);
  dcl-s reason like(text_t);
  dcl-s holdId like(id_t);
  dcl-s placedAt timestamp;

  amount = nxAmount(payload: 'amount');
  if not nxLoadAccount(nxRef(payload: 'accountNo'): 'accountNo': account: res)
     or not nxCheckBranch(ctx: account.branchCode: 'accountNo': res)
     or not nxCheckUsable(account: 'DEBIT': 'accountNo': res)
     or not nxCheckScale(payload: 'amount': account.postingScale: res)
     or not nxCheckFunds(account: amount: 'amount': res)
     or not nxAuthoriseService(ctx: payload: 'Hold on account ' + account.accountNo: res);
    return;
  endif;

  holdId = nxNextId('HD': res);
  if holdId = '';
    return;
  endif;
  reason = nxText(payload: 'reason');
  placedAt = nxNow();
  exec sql
    insert into ACCOUNT_HOLD (hold_id, account_no, amount, reason, placed_by, placed_at)
    values (:holdId, :account.accountNo, :amount, :reason, :ctx.userId, :placedAt);
  if nxSqlOk(sqlstate: sqlcode: 'insert hold': res);
    res.status = NX_COMPLETED;
    nxAddDetail(res: 'holdId': holdId);
  endif;
end-proc;

dcl-proc nxHoldRelease export;
  dcl-pi *n;
    ctx     likeds(ctx_t);
    payload likeds(payload_t) const;
    res     likeds(result_t);
  end-pi;

  dcl-ds account likeds(account_t);
  dcl-s holdId like(ref_t);
  dcl-s accountNo varchar(12);
  dcl-s releasedAt timestamp;

  holdId = nxRef(payload: 'holdId');
  // The first read tells which account to lock, the second one decides. Between them another
  // command may have released the hold.
  if not findHold(holdId: accountNo: res)
     or not nxLoadAccount(accountNo: 'holdId': account: res)
     or not findHold(holdId: accountNo: res)
     or not nxCheckBranch(ctx: account.branchCode: 'holdId': res)
     or not nxAuthoriseService(ctx: payload: 'Release of hold ' + holdId + ' on account '
                               + account.accountNo: res);
    return;
  endif;

  // After an approval ctx.userId is the maker of the request, the one who releases the hold.
  releasedAt = nxNow();
  exec sql
    update ACCOUNT_HOLD
       set status = 'RELEASED',
           released_by = :ctx.userId,
           released_at = :releasedAt
     where hold_id = :holdId;
  if nxSqlOk(sqlstate: sqlcode: 'release hold': res);
    res.status = NX_COMPLETED;
    nxAddDetail(res: 'holdId': holdId);
  endif;
end-proc;

dcl-proc nxVaOpen export;
  dcl-pi *n;
    ctx     likeds(ctx_t);
    payload likeds(payload_t) const;
    res     likeds(result_t);
  end-pi;

  dcl-ds account likeds(account_t);
  dcl-s name like(text_t);
  dcl-s number int(20);
  dcl-s vaNo varchar(20);

  if not nxLoadAccount(nxRef(payload: 'accountNo'): 'accountNo': account: res)
     or not nxCheckBranch(ctx: account.branchCode: 'accountNo': res)
     or not nxCheckCredit(account: 'accountNo': res);
    return;
  endif;
  if account.currency <> NX_IDR;
    nxFail(res: NXE_CURRENCY_MISMATCH: 'accountNo');
    return;
  endif;
  if not nxAuthoriseService(ctx: payload: 'Virtual account for account ' + account.accountNo: res);
    return;
  endif;

  number = nxNextSeries('VA' + account.branchCode: res);
  if number = 0;
    return;
  endif;
  vaNo = VA_PREFIX + account.branchCode + %editc(%dec(number: 9: 0): 'X');
  name = nxText(payload: 'name');
  exec sql
    insert into VIRTUAL_ACCOUNT (va_no, name, account_no)
    values (:vaNo, :name, :account.accountNo);
  if nxSqlOk(sqlstate: sqlcode: 'insert virtual account': res);
    res.status = NX_COMPLETED;
    nxAddDetail(res: 'vaNo': vaNo);
  endif;
end-proc;

dcl-proc nxVaClose export;
  dcl-pi *n;
    ctx     likeds(ctx_t);
    payload likeds(payload_t) const;
    res     likeds(result_t);
  end-pi;

  dcl-ds account likeds(account_t);
  dcl-s vaNo like(ref_t);
  dcl-s accountNo varchar(12);

  vaNo = nxRef(payload: 'vaNo');
  // Read twice for the same reason as a hold.
  if not nxFindVirtualAccount(vaNo: accountNo: res)
     or not nxLoadAccount(accountNo: 'vaNo': account: res)
     or not nxFindVirtualAccount(vaNo: accountNo: res)
     or not nxCheckBranch(ctx: account.branchCode: 'vaNo': res)
     or not nxAuthoriseService(ctx: payload: 'Closing of virtual account ' + vaNo: res);
    return;
  endif;
  exec sql
    update VIRTUAL_ACCOUNT
       set status = 'CLOSED'
     where va_no = :vaNo;
  if nxSqlOk(sqlstate: sqlcode: 'close virtual account': res);
    res.status = NX_COMPLETED;
    nxAddDetail(res: 'vaNo': vaNo);
  endif;
end-proc;

// Account of an active hold. HOLD_NOT_FOUND also for a released one.
dcl-proc findHold;
  dcl-pi *n ind;
    holdId    like(ref_t) const;
    accountNo varchar(12);
    res       likeds(result_t);
  end-pi;

  dcl-s status varchar(8);

  exec sql
    select account_no, status
      into :accountNo, :status
      from ACCOUNT_HOLD
     where hold_id = :holdId;
  if not nxSqlOk(sqlstate: sqlcode: 'read hold': res);
    return *off;
  endif;
  if sqlcode = 100 or status <> 'ACTIVE';
    nxFail(res: NXE_HOLD_NOT_FOUND: 'holdId');
    return *off;
  endif;
  return *on;
end-proc;

dcl-proc nxFindVirtualAccount export;
  dcl-pi *n ind;
    vaNo      like(ref_t) const;
    accountNo varchar(12);
    res       likeds(result_t);
  end-pi;

  dcl-s status varchar(8);

  exec sql
    select account_no, status
      into :accountNo, :status
      from VIRTUAL_ACCOUNT
     where va_no = :vaNo;
  if not nxSqlOk(sqlstate: sqlcode: 'read virtual account': res);
    return *off;
  endif;
  if sqlcode = 100 or status <> 'ACTIVE';
    nxFail(res: NXE_VA_NOT_FOUND: 'vaNo');
    return *off;
  endif;
  return *on;
end-proc;
