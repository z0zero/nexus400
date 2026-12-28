**free
ctl-opt nomain
        datfmt(*iso)
        decedit('0.')
        reqprexp(*require)
        option(*srcstmt: *nodebugio)
        text('Nexus400 tills and cash');

/include 'qrpgleref/nxopsint.rpgleinc'
/include 'qrpgleref/nxrules.rpgleinc'

exec sql set option commit = *cs, naming = *sql, datfmt = *iso, closqlcsr = *endactgrp;

dcl-proc nxLockUserTill export;
  dcl-pi *n ind;
    userId varchar(10) const;
    till   likeds(till_t);
    res    likeds(result_t);
  end-pi;

  dcl-s tillId varchar(20);

  clear till;
  exec sql
    select till_id
      into :tillId
      from TILL
     where user_id = :userId
       and status = 'OPEN'
      with rs use and keep exclusive locks;
  if not nxSqlOk(sqlstate: sqlcode: 'lock till of user': res);
    return *off;
  endif;
  if sqlcode = 100;
    nxFail(res: NXE_TILL_NOT_OPEN);
    return *off;
  endif;
  return nxLockTill(tillId: till: res);
end-proc;

dcl-proc nxLockTill export;
  dcl-pi *n ind;
    tillId varchar(20) const;
    till   likeds(till_t);
    res    likeds(result_t);
  end-pi;

  dcl-ds found likeds(till_t) inz(*likeds);

  clear till;
  exec sql
    select till_id, user_id, branch_code, business_date, currency, status, opening_amount,
           cash_in, cash_out, opening_amount + cash_in - cash_out
      into :found.tillId, :found.userId, :found.branchCode, :found.businessDate,
           :found.currency, :found.status, :found.opening, :found.cashIn, :found.cashOut,
           :found.expected
      from TILL
     where till_id = :tillId
      with rs use and keep exclusive locks;
  if not nxSqlOk(sqlstate: sqlcode: 'lock till': res);
    return *off;
  endif;
  if sqlcode <> 100;
    till = found;
  endif;
  return *on;
end-proc;

dcl-proc nxMoveTill export;
  dcl-pi *n ind;
    tillId varchar(20) const;
    amount like(money_t) const;
    res    likeds(result_t);
  end-pi;

  dcl-s received like(money_t);
  dcl-s paid like(money_t);

  if amount >= 0;
    received = amount;
  else;
    paid = -amount;
  endif;
  exec sql
    update TILL
       set cash_in = cash_in + :received,
           cash_out = cash_out + :paid
     where till_id = :tillId;
  return nxSqlOk(sqlstate: sqlcode: 'update till': res);
end-proc;

dcl-proc nxTillOpen export;
  dcl-pi *n;
    ctx     likeds(ctx_t);
    payload likeds(payload_t) const;
    res     likeds(result_t);
  end-pi;

  dcl-ds draft likeds(draft_t);
  dcl-s amount like(money_t);
  dcl-s openCount int(10);
  dcl-s tillId like(id_t);
  dcl-s openedAt timestamp;
  dcl-s journalNo int(20);

  exec sql
    select count(*)
      into :openCount
      from TILL
     where user_id = :ctx.userId
       and status = 'OPEN';
  if not nxSqlOk(sqlstate: sqlcode: 'read open tills': res);
    return;
  endif;
  if openCount > 0;
    nxFail(res: NXE_TILL_ALREADY_OPEN);
    return;
  endif;
  if not nxCheckScale(payload: 'amount': nxPostingScale(NX_IDR): res);
    return;
  endif;

  amount = nxAmount(payload: 'amount');
  tillId = nxNextId('TL': res);
  if tillId = '';
    return;
  endif;
  openedAt = nxNow();
  // Index TILLOPEN refuses a second open till when two requests pass the check above together.
  exec sql
    insert into TILL
           (till_id, user_id, branch_code, business_date, currency, opening_amount, opened_at)
    values (:tillId, :ctx.userId, :ctx.branchCode, :ctx.businessDate, 'IDR', :amount, :openedAt);
  if not nxSqlOk(sqlstate: sqlcode: 'insert till': res);
    return;
  endif;

  nxDraftOpen(draft: 'TIL': nxOriginBranch(ctx: ''): '');
  draft.tillId = tillId;
  nxDraftGl(draft: ctx.branchCode: NX_GL_TELLER_CASH: NX_IDR: NX_DEBIT: amount);
  nxDraftGl(draft: ctx.branchCode: NX_GL_VAULT: NX_IDR: NX_CREDIT: amount);
  journalNo = nxPost(ctx: draft: res);
end-proc;

dcl-proc nxTillClose export;
  dcl-pi *n;
    ctx     likeds(ctx_t);
    payload likeds(payload_t) const;
    res     likeds(result_t);
  end-pi;

  dcl-ds till likeds(till_t);
  dcl-ds draft likeds(draft_t);
  dcl-ds finding likeds(exception_t) inz(*likeds);
  dcl-s counted like(money_t);
  dcl-s difference like(money_t);
  dcl-s closedAt timestamp;
  dcl-s exceptionId like(id_t);
  dcl-s journalNo int(20);

  if not nxLockUserTill(ctx.userId: till: res)
     or not nxCheckScale(payload: 'countedAmount': nxPostingScale(NX_IDR): res);
    return;
  endif;
  counted = nxAmount(payload: 'countedAmount');
  difference = counted - till.expected;

  closedAt = nxNow();
  exec sql
    update TILL
       set status = 'CLOSED',
           counted_amount = :counted,
           closed_at = :closedAt
     where till_id = :till.tillId;
  if not nxSqlOk(sqlstate: sqlcode: 'close till': res);
    return;
  endif;

  res.detail = '"tillDifference":"' + nxMoneyText(difference) + '"';
  if difference <> 0;
    finding.exceptionType = 'CASH_DIFFERENCE';
    finding.businessDate = ctx.businessDate;
    finding.branchCode = till.branchCode;
    finding.amount = %abs(difference);
    finding.currency = till.currency;
    finding.sourceRef = till.tillId;
    finding.detail = 'Counted ' + nxMoneyText(counted) + ', expected '
                   + nxMoneyText(till.expected) + '.';
    finding.uniqueMarker = 'CASH_DIFFERENCE:' + till.tillId;
    exceptionId = nxOpenException(finding: res);
    if exceptionId = '';
      return;
    endif;
    res.detail += ',"exceptionId":"' + exceptionId + '"';
  endif;

  nxDraftOpen(draft: 'TIC': nxOriginBranch(ctx: ''): '');
  draft.tillId = till.tillId;
  nxDraftGl(draft: till.branchCode: NX_GL_VAULT: till.currency: NX_DEBIT: counted);
  if difference < 0;
    nxDraftGl(draft: till.branchCode: NX_GL_SHORTAGE: till.currency: NX_DEBIT: -difference);
  endif;
  nxDraftGl(draft: till.branchCode: NX_GL_TELLER_CASH: till.currency: NX_CREDIT: till.expected);
  if difference > 0;
    nxDraftGl(draft: till.branchCode: NX_GL_OVERAGE: till.currency: NX_CREDIT: difference);
  endif;
  journalNo = nxPost(ctx: draft: res);
end-proc;

dcl-proc nxCashDeposit export;
  dcl-pi *n;
    ctx     likeds(ctx_t);
    payload likeds(payload_t) const;
    res     likeds(result_t);
  end-pi;

  dcl-ds till likeds(till_t);
  dcl-ds account likeds(account_t);
  dcl-ds draft likeds(draft_t);
  dcl-s amount like(money_t);
  dcl-s journalNo int(20);

  if not nxLockUserTill(ctx.userId: till: res)
     or not nxLoadAccount(nxRef(payload: 'accountNo'): 'accountNo': account: res)
     or not nxCheckCredit(account: 'accountNo': res)
     or not checkCash(ctx: payload: account: res);
    return;
  endif;
  amount = nxAmount(payload: 'amount');
  if not authoriseCash(ctx: payload: account: 'Cash deposit': res);
    return;
  endif;

  nxDraftOpen(draft: 'DEP': nxOriginBranch(ctx: ''): nxText(payload: 'narrative'));
  draft.tillId = till.tillId;
  nxDraftGl(draft: till.branchCode: NX_GL_TELLER_CASH: NX_IDR: NX_DEBIT: amount);
  nxDraftAccount(draft: account: NX_CREDIT: amount);
  if nxMoveTill(till.tillId: amount: res);
    journalNo = nxPost(ctx: draft: res);
  endif;
end-proc;

dcl-proc nxCashWithdraw export;
  dcl-pi *n;
    ctx     likeds(ctx_t);
    payload likeds(payload_t) const;
    res     likeds(result_t);
  end-pi;

  dcl-ds till likeds(till_t);
  dcl-ds account likeds(account_t);
  dcl-ds draft likeds(draft_t);
  dcl-s amount like(money_t);
  dcl-s journalNo int(20);

  amount = nxAmount(payload: 'amount');
  if not nxLockUserTill(ctx.userId: till: res)
     or not nxLoadAccount(nxRef(payload: 'accountNo'): 'accountNo': account: res)
     or not nxCheckDebit(account: 'accountNo': res)
     or not checkCash(ctx: payload: account: res)
     or not nxCheckFunds(account: amount: 'amount': res);
    return;
  endif;
  if till.expected < amount;
    nxFail(res: NXE_TILL_INSUFFICIENT_CASH: 'amount');
    return;
  endif;
  if not authoriseCash(ctx: payload: account: 'Cash withdrawal': res);
    return;
  endif;

  nxDraftOpen(draft: 'WDL': nxOriginBranch(ctx: ''): nxText(payload: 'narrative'));
  draft.tillId = till.tillId;
  nxDraftAccount(draft: account: NX_DEBIT: amount);
  nxDraftGl(draft: till.branchCode: NX_GL_TELLER_CASH: NX_IDR: NX_CREDIT: amount);
  if nxMoveTill(till.tillId: -amount: res)
     and nxUseLimit(ctx: account: amount: res);
    journalNo = nxPost(ctx: draft: res);
  endif;
end-proc;

// Checks that deposit and withdrawal share: currency, scale, limits.
dcl-proc checkCash;
  dcl-pi *n ind;
    ctx     likeds(ctx_t) const;
    payload likeds(payload_t) const;
    account likeds(account_t) const;
    res     likeds(result_t);
  end-pi;

  if account.currency <> NX_IDR;
    nxFail(res: NXE_CURRENCY_MISMATCH: 'accountNo');
    return *off;
  endif;
  return nxCheckScale(payload: 'amount': account.postingScale: res)
         and nxCheckLimits(ctx: account: nxAmount(payload: 'amount'): 'amount': res);
end-proc;

dcl-proc authoriseCash;
  dcl-pi *n ind;
    ctx     likeds(ctx_t) const;
    payload likeds(payload_t) const;
    account likeds(account_t) const;
    title   varchar(20) const;
    res     likeds(result_t);
  end-pi;

  dcl-ds terms likeds(terms_t) inz(*likeds);

  terms.hasAmount = *on;
  terms.amount = nxAmount(payload: 'amount');
  terms.currency = account.currency;
  terms.originBranch = nxOriginBranch(ctx: '');
  terms.summary = title + ' ' + nxMoneyText(terms.amount) + ' ' + account.currency
                + ', account ' + account.accountNo;
  return nxAuthorise(ctx: payload: terms: res);
end-proc;
