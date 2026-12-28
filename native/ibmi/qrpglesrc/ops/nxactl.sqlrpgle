**free
ctl-opt nomain
        datfmt(*iso)
        decedit('0.')
        reqprexp(*require)
        option(*srcstmt: *nodebugio)
        text('Nexus400 account status and closing');

/include 'qrpgleref/nxops.rpgleinc'
/include 'qrpgleref/nxrules.rpgleinc'

exec sql set option commit = *cs, naming = *sql, datfmt = *iso, closqlcsr = *endactgrp;

dcl-proc nxAcctRestrict export;
  dcl-pi *n;
    ctx     likeds(ctx_t);
    payload likeds(payload_t) const;
    res     likeds(result_t);
  end-pi;

  dcl-ds account likeds(account_t);
  dcl-s restriction varchar(6);

  restriction = nxRef(payload: 'restriction');
  if not loadOwnOpen(ctx: payload: account: res)
     or not nxAuthoriseService(ctx: payload: 'Restriction ' + restriction + ' of account '
                               + account.accountNo: res);
    return;
  endif;
  exec sql
    update ACCOUNT
       set restriction = :restriction
     where account_no = :account.accountNo;
  if nxSqlOk(sqlstate: sqlcode: 'restrict account': res);
    res.status = NX_COMPLETED;
    nxAddDetail(res: 'accountNo': account.accountNo);
  endif;
end-proc;

dcl-proc nxAcctReactivate export;
  dcl-pi *n;
    ctx     likeds(ctx_t);
    payload likeds(payload_t) const;
    res     likeds(result_t);
  end-pi;

  dcl-ds account likeds(account_t);

  if not loadOwnOpen(ctx: payload: account: res);
    return;
  endif;
  if account.status <> 'INACTIVE' and account.status <> 'DORMANT';
    nxFail(res: NXE_VALIDATION_FAILED: 'accountNo': 'The account is neither inactive nor dormant.');
    return;
  endif;
  if not nxAuthoriseService(ctx: payload: 'Reactivation of account ' + account.accountNo: res);
    return;
  endif;
  exec sql
    update ACCOUNT
       set status = 'ACTIVE',
           last_customer_txn_on = :ctx.businessDate,
           reactivated_on = :ctx.businessDate
     where account_no = :account.accountNo;
  if nxSqlOk(sqlstate: sqlcode: 'reactivate account': res);
    res.status = NX_COMPLETED;
    nxAddDetail(res: 'accountNo': account.accountNo);
  endif;
end-proc;

dcl-proc nxAcctClose export;
  dcl-pi *n;
    ctx     likeds(ctx_t);
    payload likeds(payload_t) const;
    res     likeds(result_t);
  end-pi;

  dcl-ds account likeds(account_t);
  dcl-ds payout likeds(account_t);
  dcl-ds terms likeds(terms_t) inz(*likeds);
  dcl-ds draft likeds(draft_t);
  dcl-s accountNo like(ref_t);
  dcl-s payoutNo like(ref_t);
  dcl-s gross like(money_t);
  dcl-s tax like(money_t);
  dcl-s total like(money_t);
  dcl-s journalNo int(20);

  accountNo = nxRef(payload: 'accountNo');
  payoutNo = nxRef(payload: 'payoutAccountNo');
  // The payout account is judged last, but both locks are taken in ascending order.
  if not nxLockAccounts(accountNo: payoutNo: res)
     or not nxLoadAccount(accountNo: 'accountNo': account: res)
     or not nxCheckBranch(ctx: account.branchCode: 'accountNo': res)
     or not nxCheckUsable(account: 'DEBIT': 'accountNo': res)
     or not checkNoObligations(account: res)
     or not nxTaxOnInterest(account.accruedPosted: account.currency: account.ledger: tax: res);
    return;
  endif;
  gross = account.accruedPosted;
  total = account.ledger + gross - tax;
  if payoutNo <> '';
    if not loadPayout(account: payoutNo: payout: res);
      return;
    endif;
  elseif total <> 0;
    nxFail(res: NXE_BALANCE_NOT_ZERO: 'accountNo': 'A payout account is needed.');
    return;
  endif;

  terms.hasAmount = (payoutNo <> '');
  terms.amount = total;
  terms.currency = account.currency;
  terms.originBranch = nxOriginBranch(ctx: account.branchCode);
  terms.summary = 'Closing of account ' + account.accountNo + ', payout ' + nxMoneyText(total)
                + ' ' + account.currency;
  if not nxAuthorise(ctx: payload: terms: res);
    return;
  endif;

  nxDraftOpen(draft: 'CLS': terms.originBranch: nxText(payload: 'reason'));
  nxDraftGl(draft: account.branchCode: NX_GL_PAYABLE: account.currency: NX_DEBIT: gross);
  nxDraftAccount(draft: account: NX_CREDIT: gross);
  nxDraftAccount(draft: account: NX_DEBIT: tax);
  nxDraftGl(draft: account.branchCode: NX_GL_TAX: account.currency: NX_CREDIT: tax);
  if payoutNo <> '';
    nxDraftAccount(draft: account: NX_DEBIT: total);
    nxDraftAccount(draft: payout: NX_CREDIT: total);
  endif;
  journalNo = nxPost(ctx: draft: res);
  if res.errorSymbol = '' and not res.retry
     and nxCloseAccount(ctx: account.accountNo: res);
    nxAddDetail(res: 'accountNo': account.accountNo);
  endif;
end-proc;

// The account of a restriction or reactivation: savings or giro, own branch, not closed.
dcl-proc loadOwnOpen;
  dcl-pi *n ind;
    ctx     likeds(ctx_t) const;
    payload likeds(payload_t) const;
    account likeds(account_t);
    res     likeds(result_t);
  end-pi;

  return nxLoadAccount(nxRef(payload: 'accountNo'): 'accountNo': account: res)
         and nxCheckBranch(ctx: account.branchCode: 'accountNo': res)
         and nxCheckOpen(account: 'accountNo': res);
end-proc;

// Whatever still needs the account keeps it open: holds, the payout of a deposit, the collection
// of a loan, payments to a virtual account and a payment order that may come back.
dcl-proc checkNoObligations;
  dcl-pi *n ind;
    account likeds(account_t) const;
    res     likeds(result_t);
  end-pi;

  dcl-s obligations int(10);
  dcl-s openOrders int(10);

  // The status is counted, not searched for. Db2 for i passes over a row whose uncommitted change
  // takes it out of the search, and the loan is active again when that repayment is rolled back.
  exec sql
    select coalesce(sum(case when status = 'ACTIVE' then 1 else 0 end), 0)
      into :obligations
      from (select status from TERM_DEPOSIT where linked_account_no = :account.accountNo
            union all
            select status from LOAN where settlement_account_no = :account.accountNo
            union all
            select status from VIRTUAL_ACCOUNT where account_no = :account.accountNo) as obligation;
  if not nxSqlOk(sqlstate: sqlcode: 'count obligations': res);
    return *off;
  endif;

  // An order is locked before its account, so waiting for one here could deadlock. WITH UR never
  // waits. It sees nothing that could be rolled back, because an order starts and ends only under
  // the lock of its account, and this command holds it.
  exec sql
    select count(*)
      into :openOrders
      from PAYMENT_ORDER
     where account_no = :account.accountNo
       and status in ('SENT', 'IN_DOUBT')
      with ur;
  if not nxSqlOk(sqlstate: sqlcode: 'count open orders': res);
    return *off;
  endif;

  if account.holds > 0 or obligations > 0 or openOrders > 0;
    nxFail(res: NXE_BALANCE_NOT_ZERO: 'accountNo': 'The account is still in use.');
    return *off;
  endif;
  return *on;
end-proc;

dcl-proc loadPayout;
  dcl-pi *n ind;
    account  likeds(account_t) const;
    payoutNo like(ref_t) const;
    payout   likeds(account_t);
    res      likeds(result_t);
  end-pi;

  if not nxLoadAccount(payoutNo: 'payoutAccountNo': payout: res);
    return *off;
  endif;
  if payout.accountNo = account.accountNo;
    nxFail(res: NXE_SAME_ACCOUNT: 'payoutAccountNo');
    return *off;
  endif;
  if not nxCheckCredit(payout: 'payoutAccountNo': res);
    return *off;
  endif;
  if payout.currency <> account.currency;
    nxFail(res: NXE_CURRENCY_MISMATCH: 'payoutAccountNo');
    return *off;
  endif;
  return *on;
end-proc;

dcl-proc nxTaxOnInterest export;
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
