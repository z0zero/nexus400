**free
ctl-opt nomain
        datfmt(*iso)
        decedit('0.')
        reqprexp(*require)
        option(*srcstmt: *nodebugio)
        text('Nexus400 term deposits');

/include 'qrpgleref/nxopsint.rpgleinc'
/include 'qrpgleref/nxrules.rpgleinc'

// status stays empty when an account has no deposit.
dcl-ds deposit_t qualified template inz;
  linkedAccountNo varchar(12);
  principal       packed(19: 2);
  status          varchar(7);
end-ds;

exec sql set option commit = *cs, naming = *sql, datfmt = *iso, closqlcsr = *endactgrp;

dcl-proc nxTdOpen export;
  dcl-pi *n;
    ctx     likeds(ctx_t);
    payload likeds(payload_t) const;
    res     likeds(result_t);
  end-pi;

  dcl-ds source likeds(account_t);
  dcl-ds account likeds(account_t);
  dcl-ds product likeds(product_t);
  dcl-ds terms likeds(terms_t) inz(*likeds);
  dcl-ds draft likeds(draft_t);
  dcl-s amount like(money_t);
  dcl-s instruction varchar(18);
  dcl-s maturityDate date(*iso);
  dcl-s journalNo int(20);

  if not nxLoadAccount(nxRef(payload: 'fromAccountNo'): 'fromAccountNo': source: res)
     or not nxCheckDebit(source: 'fromAccountNo': res)
     or not nxFindProduct(nxRef(payload: 'productCode'): NX_IDR: product: res);
    return;
  endif;
  if product.kind <> 'TERM_DEPOSIT';
    nxFail(res: NXE_PRODUCT_NOT_ELIGIBLE: 'productCode');
    return;
  endif;
  if source.currency <> NX_IDR;
    nxFail(res: NXE_CURRENCY_MISMATCH: 'fromAccountNo');
    return;
  endif;
  if not nxCheckScale(payload: 'amount': source.postingScale: res);
    return;
  endif;
  amount = nxAmount(payload: 'amount');
  if amount < product.minPlacement;
    nxFail(res: NXE_AMOUNT_INVALID: 'amount': 'Below the minimum placement.');
    return;
  endif;
  if not nxCheckFunds(source: amount: 'amount': res);
    return;
  endif;

  terms.hasAmount = *on;
  terms.amount = amount;
  terms.currency = source.currency;
  terms.originBranch = nxOriginBranch(ctx: source.branchCode);
  terms.summary = 'Term deposit ' + product.code + ', ' + nxMoneyText(amount) + ' '
                + source.currency + ' from ' + source.accountNo;
  if not nxAuthorise(ctx: payload: terms: res)
     or not nxLockCustomer(source.cifNo: 'fromAccountNo': res)
     or not nxOpenAccountRow(ctx: source.cifNo: product.code: source.currency: source.branchCode:
                             account: res);
    return;
  endif;

  // The rate is copied, so a later change of the product does not touch a running deposit.
  instruction = nxRef(payload: 'instruction');
  maturityDate = nxAddMonths(ctx.businessDate: product.termMonths);
  exec sql
    insert into TERM_DEPOSIT
           (account_no, linked_account_no, principal, rate, term_months, start_date,
            maturity_date, instruction)
    values (:account.accountNo, :source.accountNo, :amount, :product.rate, :product.termMonths,
            :ctx.businessDate, :maturityDate, :instruction);
  if not nxSqlOk(sqlstate: sqlcode: 'insert term deposit': res);
    return;
  endif;

  nxDraftOpen(draft: 'TDO': terms.originBranch: '');
  nxDraftAccount(draft: source: NX_DEBIT: amount);
  nxDraftAccount(draft: account: NX_CREDIT: amount);
  journalNo = nxPost(ctx: draft: res);
  if res.errorSymbol = '' and not res.retry;
    nxAddDetail(res: 'accountNo': account.accountNo);
  endif;
end-proc;

dcl-proc nxTdBreak export;
  dcl-pi *n;
    ctx     likeds(ctx_t);
    payload likeds(payload_t) const;
    res     likeds(result_t);
  end-pi;

  dcl-ds account likeds(account_t);
  dcl-ds linked likeds(account_t);
  dcl-ds deposit likeds(deposit_t);
  dcl-ds terms likeds(terms_t) inz(*likeds);
  dcl-ds draft likeds(draft_t);
  dcl-s accountNo like(ref_t);
  dcl-s journalNo int(20);

  accountNo = nxRef(payload: 'accountNo');
  // The first read only tells which linked account to lock together with the deposit. Everything
  // else is decided on the second one.
  if not readDeposit(accountNo: deposit: res)
     or not nxLockAccounts(accountNo: deposit.linkedAccountNo: res)
     or not loadActiveDeposit(ctx: accountNo: account: deposit: res)
     or not nxLoadAccount(deposit.linkedAccountNo: 'accountNo': linked: res);
    return;
  endif;

  terms.originBranch = nxOriginBranch(ctx: account.branchCode);
  terms.summary = 'Early break of term deposit ' + account.accountNo + ', '
                + nxMoneyText(deposit.principal) + ' ' + account.currency + ' to '
                + linked.accountNo;
  if not nxAuthorise(ctx: payload: terms: res);
    return;
  endif;

  // The customer loses the interest: what was accrued goes back to the expense account.
  nxDraftOpen(draft: 'TDB': terms.originBranch: nxText(payload: 'reason'));
  nxDraftGl(draft: account.branchCode: NX_GL_PAYABLE: account.currency: NX_DEBIT:
            account.accruedPosted);
  nxDraftGl(draft: account.branchCode: NX_GL_TERM_INTEREST: account.currency: NX_CREDIT:
            account.accruedPosted);
  nxDraftAccount(draft: account: NX_DEBIT: deposit.principal);
  nxDraftAccount(draft: linked: NX_CREDIT: deposit.principal);
  journalNo = nxPost(ctx: draft: res);
  if res.errorSymbol <> '' or res.retry;
    return;
  endif;
  exec sql
    update TERM_DEPOSIT
       set status = 'BROKEN'
     where account_no = :account.accountNo;
  if nxSqlOk(sqlstate: sqlcode: 'break term deposit': res)
     and nxCloseAccount(ctx: account.accountNo: res);
    nxAddDetail(res: 'accountNo': account.accountNo);
  endif;
end-proc;

dcl-proc nxTdInstruct export;
  dcl-pi *n;
    ctx     likeds(ctx_t);
    payload likeds(payload_t) const;
    res     likeds(result_t);
  end-pi;

  dcl-ds account likeds(account_t);
  dcl-ds deposit likeds(deposit_t);
  dcl-s instruction varchar(18);

  if not loadActiveDeposit(ctx: nxRef(payload: 'accountNo'): account: deposit: res)
     or not nxAuthoriseService(ctx: payload: 'Maturity instruction of term deposit '
                               + account.accountNo: res);
    return;
  endif;
  instruction = nxRef(payload: 'instruction');
  exec sql
    update TERM_DEPOSIT
       set instruction = :instruction
     where account_no = :account.accountNo;
  if nxSqlOk(sqlstate: sqlcode: 'change maturity instruction': res);
    res.status = NX_COMPLETED;
    nxAddDetail(res: 'accountNo': account.accountNo);
  endif;
end-proc;

// Locks the deposit account and applies the checks that every change of a deposit starts with.
dcl-proc loadActiveDeposit;
  dcl-pi *n ind;
    ctx       likeds(ctx_t) const;
    accountNo like(ref_t) const;
    account   likeds(account_t);
    deposit   likeds(deposit_t);
    res       likeds(result_t);
  end-pi;

  if not nxLoadAccount(accountNo: 'accountNo': account: res)
     or not nxCheckBranch(ctx: account.branchCode: 'accountNo': res)
     or not readDeposit(accountNo: deposit: res);
    return *off;
  endif;
  if deposit.status <> 'ACTIVE';
    nxFail(res: NXE_TD_NOT_ACTIVE: 'accountNo');
    return *off;
  endif;
  return *on;
end-proc;

dcl-proc readDeposit;
  dcl-pi *n ind;
    accountNo like(ref_t) const;
    deposit   likeds(deposit_t);
    res       likeds(result_t);
  end-pi;

  dcl-ds found likeds(deposit_t) inz(*likeds);

  clear deposit;
  exec sql
    select linked_account_no, principal, status
      into :found.linkedAccountNo, :found.principal, :found.status
      from TERM_DEPOSIT
     where account_no = :accountNo;
  if not nxSqlOk(sqlstate: sqlcode: 'read term deposit': res);
    return *off;
  endif;
  if sqlcode <> 100;
    deposit = found;
  endif;
  return *on;
end-proc;
