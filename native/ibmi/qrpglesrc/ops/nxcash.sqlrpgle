**free
ctl-opt nomain
        datfmt(*iso)
        decedit('0.')
        reqprexp(*require)
        option(*srcstmt: *nodebugio)
        text('Nexus400 tills and cash');

/include 'qrpgleref/nxopsint.rpgleinc'
/include 'qrpgleref/nxrules.rpgleinc'

// *curcmt: the vault sum reads journal lines that other jobs are inserting. Waiting for them could
// deadlock and is not needed, because VAULT_LOCK serialises everything that takes cash out.
exec sql set option commit = *cs, naming = *sql, datfmt = *iso, closqlcsr = *endactgrp,
                    conacc = *curcmt;

dcl-proc nxCheckVault export;
  dcl-pi *n ind;
    draft likeds(draft_t) const;
    field varchar(40) const;
    res   likeds(result_t);
  end-pi;

  dcl-s place varchar(6);
  dcl-s branchCode varchar(3);
  dcl-s currency varchar(3);
  dcl-s lockedBranch varchar(3);
  dcl-s taken like(money_t);
  dcl-s cash like(money_t);

  place = nextVault(draft: '': taken);
  dow place <> '';
    if taken > 0;
      branchCode = %subst(place: 1: 3);
      currency = %subst(place: 4: 3);
      if branchCode <> lockedBranch and not lockVault(branchCode: res);
        return *off;
      endif;
      lockedBranch = branchCode;
      // The literal must stay a literal: the index on vault lines holds GL 1010 only.
      exec sql
        select coalesce(sum(case dr_cr when 'D' then amount else - amount end), 0)
          into :cash
          from JOURNAL_LINE
         where gl_code = '1010'
           and branch_code = :branchCode
           and currency = :currency;
      if not nxSqlOk(sqlstate: sqlcode: 'read vault cash': res);
        return *off;
      endif;
      if taken > %max(cash: 0);
        nxFail(res: NXE_VAULT_INSUFFICIENT_CASH: field);
        return *off;
      endif;
    endif;
    place = nextVault(draft: place: taken);
  enddo;
  return *on;
end-proc;

// Branch and currency of the vault that follows another one in ascending order, or an empty string,
// and the net credit of the draft there.
dcl-proc nextVault;
  dcl-pi *n varchar(6);
    draft likeds(draft_t) const;
    after varchar(6) const;
    taken like(money_t);
  end-pi;

  dcl-s index int(10);
  dcl-s this varchar(6);
  dcl-s found varchar(6);

  taken = 0;
  for index = 1 to draft.lineCount;
    if draft.lines(index).glCode <> NX_GL_VAULT;
      iter;
    endif;
    this = draft.lines(index).branchCode + draft.lines(index).currency;
    if this <= after or (found <> '' and this > found);
      iter;
    endif;
    if this <> found;
      found = this;
      taken = 0;
    endif;
    if draft.lines(index).side = NX_CREDIT;
      taken += draft.lines(index).amount;
    else;
      taken -= draft.lines(index).amount;
    endif;
  endfor;
  return found;
end-proc;

dcl-proc lockVault;
  dcl-pi *n ind;
    branchCode varchar(3) const;
    res        likeds(result_t);
  end-pi;

  dcl-s locked varchar(3);

  exec sql
    select branch_code
      into :locked
      from VAULT_LOCK
     where branch_code = :branchCode
      with rs use and keep exclusive locks;
  if not nxSqlOk(sqlstate: sqlcode: 'lock vault': res);
    return *off;
  endif;
  if sqlcode = 100;
    nxFail(res: NXE_INTERNAL_ERROR: '': 'The branch has no vault lock.');
    return *off;
  endif;
  return *on;
end-proc;

// Locks the open till of a user. An approved request runs on the till session it was made with,
// whatever till the user has opened since. field names the payload field that chose the user, if
// one did.
dcl-proc lockUserTill;
  dcl-pi *n ind;
    ctx    likeds(ctx_t) const;
    userId like(ref_t) const;
    field  varchar(40) const;
    till   likeds(till_t);
    res    likeds(result_t);
  end-pi;

  dcl-s tillId varchar(20);

  clear till;
  if ctx.approving;
    tillId = ctx.tillId;
  else;
    // Only the newest till can be open. The status is judged under its lock. A search for an open
    // till would pass over one whose closing may still be rolled back.
    exec sql
      select till_id
        into :tillId
        from TILL
       where user_id = :userId
       order by length(till_id) desc, till_id desc
       fetch first 1 row only
        with ur;
    if not nxSqlOk(sqlstate: sqlcode: 'find newest till of user': res);
      return *off;
    endif;
    if sqlcode = 100;
      tillId = '';
    endif;
  endif;
  if tillId <> '' and not nxLockTill(tillId: till: res);
    return *off;
  endif;
  if till.status <> 'OPEN';
    nxFail(res: NXE_TILL_NOT_OPEN: field);
    return *off;
  endif;
  return *on;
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
  dcl-ds terms likeds(terms_t) inz(*likeds);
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
  terms.originBranch = nxOriginBranch(ctx: '');
  nxDraftOpen(draft: 'TIL': terms.originBranch: '');
  nxDraftGl(draft: ctx.branchCode: NX_GL_TELLER_CASH: NX_IDR: NX_DEBIT: amount);
  nxDraftGl(draft: ctx.branchCode: NX_GL_VAULT: NX_IDR: NX_CREDIT: amount);
  if not nxCheckVault(draft: 'amount': res);
    return;
  endif;

  terms.hasAmount = *on;
  terms.amount = amount;
  terms.currency = NX_IDR;
  terms.summary = 'Opening of a till in branch ' + ctx.branchCode + ' with ' + nxMoneyText(amount)
                + ' ' + NX_IDR;
  if not nxAuthorise(ctx: payload: terms: res);
    return;
  endif;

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

  draft.tillId = tillId;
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
  dcl-ds terms likeds(terms_t) inz(*likeds);
  dcl-ds finding likeds(exception_t) inz(*likeds);
  dcl-s ownerId like(ref_t);
  dcl-s ownerField varchar(40);
  dcl-s counted like(money_t);
  dcl-s difference like(money_t);
  dcl-s closedAt timestamp;
  dcl-s exceptionId like(id_t);
  dcl-s journalNo int(20);

  ownerId = ctx.userId;
  if nxHas(payload: 'tellerId');
    ownerId = nxRef(payload: 'tellerId');
    ownerField = 'tellerId';
  endif;
  if ownerId <> ctx.userId and not nxHasPermission(ctx: 'till:supervise': res);
    if not res.retry;
      nxFail(res: NXE_FORBIDDEN: 'tellerId');
    endif;
    return;
  endif;
  if not lockUserTill(ctx: ownerId: ownerField: till: res);
    return;
  endif;
  if not ctx.bankScope and till.branchCode <> ctx.branchCode;
    nxFail(res: NXE_BRANCH_SCOPE: 'tellerId');
    return;
  endif;
  if not nxCheckScale(payload: 'countedAmount': nxPostingScale(NX_IDR): res);
    return;
  endif;
  counted = nxAmount(payload: 'countedAmount');
  difference = counted - till.expected;

  terms.hasAmount = *on;
  terms.amount = %abs(difference);
  terms.currency = till.currency;
  terms.originBranch = nxOriginBranch(ctx: '');
  terms.tillId = till.tillId;
  terms.summary = 'Closing of till ' + till.tillId + ' of ' + till.userId + ', difference '
                + nxMoneyText(difference) + ' ' + till.currency;
  if not isUnusual(ctx: till: difference: terms.unusual: res)
     or not nxAuthorise(ctx: payload: terms: res);
    return;
  endif;

  closedAt = nxNow();
  exec sql
    update TILL
       set status = 'CLOSED',
           counted_amount = :counted,
           closed_at = :closedAt,
           closed_on = :ctx.businessDate,
           closed_by = :ctx.userId
     where till_id = :till.tillId;
  if not nxSqlOk(sqlstate: sqlcode: 'close till': res);
    return;
  endif;

  nxDraftOpen(draft: 'TIC': terms.originBranch: '');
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
  if res.errorSymbol <> '' or res.retry;
    return;
  endif;

  nxAddDetail(res: 'tillDifference': nxMoneyText(difference));
  if difference <> 0;
    finding.exceptionType = 'CASH_DIFFERENCE';
    finding.businessDate = ctx.businessDate;
    finding.branchCode = till.branchCode;
    finding.amount = %abs(difference);
    finding.currency = till.currency;
    finding.sourceRef = res.reference;
    finding.detail = 'Counted ' + nxMoneyText(counted) + ', expected '
                   + nxMoneyText(till.expected) + '.';
    finding.uniqueMarker = 'CASH_DIFFERENCE:' + till.tillId;
    exceptionId = nxOpenException(finding: res);
    if exceptionId = '';
      return;
    endif;
    nxAddDetail(res: 'exceptionId': exceptionId);
  endif;
end-proc;

// Whether closing the till needs a second person. The differences of all sessions that the owner
// closed on the business date count together, so splitting a loss over sessions does not hide it.
dcl-proc isUnusual;
  dcl-pi *n ind;
    ctx        likeds(ctx_t) const;
    till       likeds(till_t) const;
    difference like(money_t) const;
    unusual    ind;
    res        likeds(result_t);
  end-pi;

  dcl-s earlier like(money_t);
  dcl-s allowed like(money_t);

  unusual = (difference <> 0 and till.userId <> ctx.userId);
  if difference = 0 or unusual;
    return *on;
  endif;
  exec sql
    select coalesce(sum(abs(counted_amount - (opening_amount + cash_in - cash_out))), 0)
      into :earlier
      from TILL
     where user_id = :till.userId
       and closed_on = :ctx.businessDate;
  if not nxSqlOk(sqlstate: sqlcode: 'read till differences': res);
    return *off;
  endif;
  exec sql
    select amount
      into :allowed
      from TILL_DIFFERENCE_AUTHORITY
     where role_code = :ctx.roleCode;
  if not nxSqlOk(sqlstate: sqlcode: 'read difference authority': res);
    return *off;
  endif;
  if sqlcode = 100;
    allowed = 0;
  endif;
  unusual = (earlier + %abs(difference) > allowed);
  return *on;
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

  if not lockUserTill(ctx: ctx.userId: '': till: res)
     or not nxLoadAccount(nxRef(payload: 'accountNo'): 'accountNo': account: res)
     or not nxCheckCredit(account: 'accountNo': res)
     or not checkCash(payload: account: res);
    return;
  endif;
  amount = nxAmount(payload: 'amount');
  if not authoriseCash(ctx: payload: account: till.tillId: 'Cash deposit': res)
     or not nxLockCustomer(account.cifNo: 'accountNo': res);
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
  if not lockUserTill(ctx: ctx.userId: '': till: res)
     or not nxLoadAccount(nxRef(payload: 'accountNo'): 'accountNo': account: res)
     or not nxCheckDebit(account: 'accountNo': res)
     or not checkCash(payload: account: res)
     or not nxCheckLimits(ctx: account: amount: 'amount': res)
     or not nxCheckFunds(account: amount: 'amount': res);
    return;
  endif;
  if till.expected < amount;
    nxFail(res: NXE_TILL_INSUFFICIENT_CASH: 'amount');
    return;
  endif;
  if not authoriseCash(ctx: payload: account: till.tillId: 'Cash withdrawal': res)
     or not nxLockCustomer(account.cifNo: 'accountNo': res);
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

dcl-proc checkCash;
  dcl-pi *n ind;
    payload likeds(payload_t) const;
    account likeds(account_t) const;
    res     likeds(result_t);
  end-pi;

  if account.currency <> NX_IDR;
    nxFail(res: NXE_CURRENCY_MISMATCH: 'accountNo');
    return *off;
  endif;
  return nxCheckScale(payload: 'amount': account.postingScale: res);
end-proc;

dcl-proc authoriseCash;
  dcl-pi *n ind;
    ctx     likeds(ctx_t) const;
    payload likeds(payload_t) const;
    account likeds(account_t) const;
    tillId  varchar(20) const;
    title   varchar(20) const;
    res     likeds(result_t);
  end-pi;

  dcl-ds terms likeds(terms_t) inz(*likeds);

  terms.hasAmount = *on;
  terms.amount = nxAmount(payload: 'amount');
  terms.currency = account.currency;
  terms.originBranch = nxOriginBranch(ctx: '');
  terms.tillId = tillId;
  terms.summary = title + ' ' + nxMoneyText(terms.amount) + ' ' + account.currency
                + ', account ' + account.accountNo;
  return nxAuthorise(ctx: payload: terms: res);
end-proc;
