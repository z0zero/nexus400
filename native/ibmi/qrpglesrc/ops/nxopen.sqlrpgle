**free
ctl-opt nomain
        datfmt(*iso)
        decedit('0.')
        reqprexp(*require)
        option(*srcstmt: *nodebugio)
        text('Nexus400 opening of accounts');

/include 'qrpgleref/nxopsint.rpgleinc'

exec sql set option commit = *cs, naming = *sql, datfmt = *iso, closqlcsr = *endactgrp;

dcl-proc nxAcctOpen export;
  dcl-pi *n;
    ctx     likeds(ctx_t);
    payload likeds(payload_t) const;
    res     likeds(result_t);
  end-pi;

  dcl-ds product likeds(product_t);
  dcl-ds account likeds(account_t);
  dcl-ds terms likeds(terms_t) inz(*likeds);
  dcl-s cifNo like(ref_t);
  dcl-s currency like(ref_t);

  cifNo = nxRef(payload: 'cifNo');
  currency = nxRef(payload: 'currency');
  if not nxCheckCustomer(cifNo: 'cifNo': res);
    return;
  endif;
  // Unlike the branch rule for account services this one has no exception for bank-wide roles: an
  // account is always opened in the branch of the user.
  if nxRef(payload: 'branch') <> ctx.branchCode;
    nxFail(res: NXE_BRANCH_SCOPE: 'branch');
    return;
  endif;
  if not nxFindProduct(nxRef(payload: 'productCode'): currency: product: res);
    return;
  endif;
  if product.kind <> 'SAVINGS' and product.kind <> 'GIRO';
    nxFail(res: NXE_PRODUCT_NOT_ELIGIBLE: 'productCode');
    return;
  endif;

  terms.originBranch = nxOriginBranch(ctx: '');
  terms.summary = 'Opening of a ' + product.code + ' account in ' + currency + ' for customer '
                + cifNo;
  if not nxAuthorise(ctx: payload: terms: res)
     or not nxOpenAccountRow(ctx: cifNo: product.code: currency: ctx.branchCode: account: res);
    return;
  endif;
  res.status = NX_COMPLETED;
  res.detail = '"accountNo":"' + account.accountNo + '"';
end-proc;

dcl-proc nxCheckCustomer export;
  dcl-pi *n ind;
    cifNo like(ref_t) const;
    field varchar(40) const;
    res   likeds(result_t);
  end-pi;

  dcl-s status varchar(8);

  if not nxLockCustomer(cifNo: field: res);
    return *off;
  endif;
  exec sql
    select status
      into :status
      from CUSTOMER
     where cif_no = :cifNo;
  if not nxSqlOk(sqlstate: sqlcode: 'read customer status': res);
    return *off;
  endif;
  if sqlcode = 100 or status <> 'ACTIVE';
    nxFail(res: NXE_CUSTOMER_INACTIVE: field);
    return *off;
  endif;
  return *on;
end-proc;

dcl-proc nxFindProduct export;
  dcl-pi *n ind;
    productCode like(ref_t) const;
    currency    like(ref_t) const;
    product     likeds(product_t);
    res         likeds(result_t);
  end-pi;

  dcl-ds found likeds(product_t) inz(*likeds);

  clear product;
  exec sql
    select p.code, p.account_class, p.kind, p.control_gl, coalesce(p.rate, 0),
           coalesce(p.term_months, 0), coalesce(p.min_placement, 0),
           coalesce(p.min_principal, 0), coalesce(p.max_principal, 0),
           coalesce(p.min_term_months, 0), coalesce(p.max_term_months, 0),
           coalesce(p.penalty_rate, 0), coalesce(p.provision_fee_rate, 0)
      into :found.code, :found.accountClass, :found.kind, :found.controlGl, :found.rate,
           :found.termMonths, :found.minPlacement, :found.minPrincipal, :found.maxPrincipal,
           :found.minTermMonths, :found.maxTermMonths, :found.penaltyRate,
           :found.provisionFeeRate
      from PRODUCT p
      join PRODUCT_CURRENCY c on c.product_code = p.code
     where p.code = :productCode
       and c.currency = :currency;
  if not nxSqlOk(sqlstate: sqlcode: 'read product': res);
    return *off;
  endif;
  if sqlcode = 100;
    nxFail(res: NXE_PRODUCT_NOT_ELIGIBLE: 'productCode');
    return *off;
  endif;
  product = found;
  return *on;
end-proc;

dcl-proc nxOpenAccountRow export;
  dcl-pi *n ind;
    ctx         likeds(ctx_t) const;
    cifNo       like(ref_t) const;
    productCode like(ref_t) const;
    currency    like(ref_t) const;
    branchCode  varchar(3) const;
    account     likeds(account_t);
    res         likeds(result_t);
  end-pi;

  dcl-ds product likeds(product_t);
  dcl-s number int(20);
  dcl-s accountNo varchar(12);

  if not nxFindProduct(productCode: currency: product: res);
    return *off;
  endif;
  number = nxNextSeries('ACC' + branchCode + product.accountClass: res);
  if number = 0;
    return *off;
  endif;
  // A series beyond six digits ends as INTERNAL_ERROR and never as a number used twice.
  accountNo = branchCode + product.accountClass + %editc(%dec(number: 6: 0): 'X');

  exec sql
    insert into ACCOUNT
           (account_no, cif_no, branch_code, product_code, control_gl, currency, opened_on,
            last_customer_txn_on)
    values (:accountNo, :cifNo, :branchCode, :product.code, :product.controlGl, :currency,
            :ctx.businessDate, :ctx.businessDate);
  return nxSqlOk(sqlstate: sqlcode: 'insert account': res)
         and nxLoadAccount(accountNo: 'productCode': account: res);
end-proc;
