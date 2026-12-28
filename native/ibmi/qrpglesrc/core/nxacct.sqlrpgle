**free
ctl-opt nomain
        datfmt(*iso)
        decedit('0.')
        reqprexp(*require)
        option(*srcstmt: *nodebugio)
        text('Nexus400 account locks and checks');

/include 'qrpgleref/nxcore.rpgleinc'

exec sql set option commit = *cs, naming = *sql, datfmt = *iso, closqlcsr = *endactgrp;

dcl-proc nxLoadAccount export;
  dcl-pi *n ind;
    accountNo like(ref_t) const;
    field     varchar(40) const;
    account   likeds(account_t);
    res       likeds(result_t);
  end-pi;

  if not lockAccount(accountNo: account: res);
    return *off;
  endif;
  if account.accountNo = '';
    nxFail(res: NXE_ACCOUNT_NOT_FOUND: field);
    return *off;
  endif;
  return *on;
end-proc;

dcl-proc nxLockAccounts export;
  dcl-pi *n ind;
    oneNo   like(ref_t) const;
    otherNo like(ref_t) const;
    res     likeds(result_t);
  end-pi;

  dcl-s accountNos like(ref_t) dim(NX_MAX_ACCOUNTS);

  accountNos(1) = oneNo;
  accountNos(2) = otherNo;
  return nxLockAccountList(accountNos: 2: res);
end-proc;

dcl-proc nxLockAccountList export;
  dcl-pi *n ind;
    accountNos like(ref_t) dim(NX_MAX_ACCOUNTS) const;
    count      int(10) const;
    res        likeds(result_t);
  end-pi;

  dcl-s ascending like(ref_t) dim(NX_MAX_ACCOUNTS);
  dcl-s number varchar(12);
  dcl-s index int(10);

  ascending = accountNos;
  sorta %subarr(ascending: 1: count);
  for index = 1 to count;
    if not lockRow(ascending(index): number: res);
      return *off;
    endif;
  endfor;
  return *on;
end-proc;

dcl-proc nxLoadPair export;
  dcl-pi *n ind;
    debitNo     like(ref_t) const;
    debitField  varchar(40) const;
    creditNo    like(ref_t) const;
    creditField varchar(40) const;
    debited     likeds(account_t);
    credited    likeds(account_t);
    res         likeds(result_t);
  end-pi;

  dcl-s locked ind;

  // Ascending order keeps two opposite transfers from waiting for each other.
  if debitNo <= creditNo;
    locked = lockAccount(debitNo: debited: res) and lockAccount(creditNo: credited: res);
  else;
    locked = lockAccount(creditNo: credited: res) and lockAccount(debitNo: debited: res);
  endif;
  if not locked;
    return *off;
  endif;

  if debited.accountNo = '';
    nxFail(res: NXE_ACCOUNT_NOT_FOUND: debitField);
    return *off;
  endif;
  if credited.accountNo = '';
    nxFail(res: NXE_ACCOUNT_NOT_FOUND: creditField);
    return *off;
  endif;
  if debitNo = creditNo;
    nxFail(res: NXE_SAME_ACCOUNT: creditField);
    return *off;
  endif;
  return *on;
end-proc;

// Leaves account.accountNo empty when the account does not exist.
dcl-proc lockAccount;
  dcl-pi *n ind;
    accountNo like(ref_t) const;
    account   likeds(account_t);
    res       likeds(result_t);
  end-pi;

  dcl-ds found likeds(account_t) inz(*likeds);
  dcl-s number varchar(12);
  dcl-s reactivated int(5);

  clear account;
  if not lockRow(accountNo: number: res);
    return *off;
  endif;
  if number = '';
    return *on;
  endif;

  exec sql
    select a.account_no, a.cif_no, a.branch_code, a.product_code, p.kind, a.control_gl, a.currency,
           c.posting_scale, a.status, a.restriction, a.ledger_balance, p.min_balance,
           a.accrued_interest, a.accrued_posted, a.reactivated_on, u.risk_rating, u.status,
           coalesce((select sum(h.amount)
                       from ACCOUNT_HOLD h
                      where h.account_no = a.account_no
                        and h.status = 'ACTIVE'), 0)
      into :found.accountNo, :found.cifNo, :found.branchCode, :found.productCode, :found.kind,
           :found.controlGl, :found.currency, :found.postingScale, :found.status,
           :found.restriction, :found.ledger, :found.minBalance, :found.accrued,
           :found.accruedPosted, :found.reactivatedOn:reactivated, :found.riskRating,
           :found.customerStatus, :found.holds
      from ACCOUNT a
      join PRODUCT p on p.code = a.product_code
      join CURRENCY c on c.code = a.currency
      join CUSTOMER u on u.cif_no = a.cif_no
     where a.account_no = :number;
  if not nxSqlOk(sqlstate: sqlcode: 'read account': res);
    return *off;
  endif;
  if sqlcode = 100;
    nxFail(res: NXE_INTERNAL_ERROR: '': 'The account has no product, currency or customer.');
    return *off;
  endif;

  if reactivated < 0;
    found.reactivatedOn = *loval;
  endif;
  if isTransactional(found);
    found.available = found.ledger - found.holds - found.minBalance;
  endif;
  account = found;
  return *on;
end-proc;

// Leaves number empty when the account does not exist.
dcl-proc lockRow;
  dcl-pi *n ind;
    accountNo like(ref_t) const;
    number    varchar(12);
    res       likeds(result_t);
  end-pi;

  // Only the account row may be locked exclusively. A join in this statement would lock its
  // product and customer too.
  exec sql
    select account_no
      into :number
      from ACCOUNT
     where account_no = :accountNo
      with rs use and keep exclusive locks;
  if not nxSqlOk(sqlstate: sqlcode: 'lock account': res);
    return *off;
  endif;
  if sqlcode = 100;
    number = '';
  endif;
  return *on;
end-proc;

dcl-proc isTransactional;
  dcl-pi *n ind;
    account likeds(account_t) const;
  end-pi;

  return (account.kind = 'SAVINGS' or account.kind = 'GIRO');
end-proc;

dcl-proc nxLockCustomer export;
  dcl-pi *n ind;
    cifNo like(ref_t) const;
    field varchar(40) const;
    res   likeds(result_t);
  end-pi;

  dcl-s number varchar(10);

  exec sql
    select cif_no
      into :number
      from CUSTOMER
     where cif_no = :cifNo
      with rs use and keep exclusive locks;
  if not nxSqlOk(sqlstate: sqlcode: 'lock customer': res);
    return *off;
  endif;
  if sqlcode = 100;
    nxFail(res: NXE_CUSTOMER_NOT_FOUND: field);
    return *off;
  endif;
  return *on;
end-proc;

dcl-proc nxCheckBranch export;
  dcl-pi *n ind;
    ctx        likeds(ctx_t) const;
    branchCode varchar(3) const;
    field      varchar(40) const;
    res        likeds(result_t);
  end-pi;

  if not ctx.bankScope and ctx.branchCode <> branchCode;
    nxFail(res: NXE_BRANCH_SCOPE: field);
    return *off;
  endif;
  return *on;
end-proc;

dcl-proc nxCheckOpen export;
  dcl-pi *n ind;
    account likeds(account_t) const;
    field   varchar(40) const;
    res     likeds(result_t);
  end-pi;

  if not isTransactional(account);
    nxFail(res: NXE_PRODUCT_NOT_ELIGIBLE: field);
    return *off;
  endif;
  if account.status = 'CLOSED';
    nxFail(res: NXE_ACCOUNT_CLOSED: field);
    return *off;
  endif;
  return *on;
end-proc;

dcl-proc nxCheckUsable export;
  dcl-pi *n ind;
    account   likeds(account_t) const;
    blockedBy varchar(6) const;
    field     varchar(40) const;
    res       likeds(result_t);
  end-pi;

  if not nxCheckOpen(account: field: res);
    return *off;
  endif;
  if account.restriction = blockedBy or account.restriction = 'ALL';
    nxFail(res: NXE_ACCOUNT_RESTRICTED: field);
    return *off;
  endif;
  return *on;
end-proc;

dcl-proc nxCheckDebit export;
  dcl-pi *n ind;
    account likeds(account_t) const;
    field   varchar(40) const;
    res     likeds(result_t);
  end-pi;

  if not nxCheckUsable(account: 'DEBIT': field: res);
    return *off;
  endif;
  if account.status = 'INACTIVE';
    nxFail(res: NXE_ACCOUNT_INACTIVE: field);
    return *off;
  endif;
  return checkNotDormant(account: field: res);
end-proc;

dcl-proc nxCheckCredit export;
  dcl-pi *n ind;
    account likeds(account_t) const;
    field   varchar(40) const;
    res     likeds(result_t);
  end-pi;

  return nxCheckUsable(account: 'CREDIT': field: res)
         and checkNotDormant(account: field: res);
end-proc;

dcl-proc checkNotDormant;
  dcl-pi *n ind;
    account likeds(account_t) const;
    field   varchar(40) const;
    res     likeds(result_t);
  end-pi;

  if account.status = 'DORMANT';
    nxFail(res: NXE_ACCOUNT_DORMANT: field);
    return *off;
  endif;
  return *on;
end-proc;

dcl-proc nxCheckFunds export;
  dcl-pi *n ind;
    account likeds(account_t) const;
    total   like(money_t) const;
    field   varchar(40) const;
    res     likeds(result_t);
  end-pi;

  if account.available < total;
    nxFail(res: NXE_INSUFFICIENT_FUNDS: field);
    return *off;
  endif;
  return *on;
end-proc;

dcl-proc nxCloseAccount export;
  dcl-pi *n ind;
    ctx       likeds(ctx_t) const;
    accountNo varchar(12) const;
    res       likeds(result_t);
  end-pi;

  exec sql
    update ACCOUNT
       set status = 'CLOSED',
           closed_on = :ctx.businessDate,
           accrued_interest = 0,
           accrued_posted = 0
     where account_no = :accountNo;
  return nxSqlOk(sqlstate: sqlcode: 'close account': res);
end-proc;
