**free
ctl-opt nomain
        datfmt(*iso)
        decedit('0.')
        reqprexp(*require)
        option(*srcstmt: *nodebugio)
        text('Nexus400 payments and payroll');

/include 'qrpgleref/nxopsint.rpgleinc'

exec sql set option commit = *cs, naming = *sql, datfmt = *iso, closqlcsr = *endactgrp;

dcl-proc nxAtmWithdraw export;
  dcl-pi *n;
    ctx     likeds(ctx_t);
    payload likeds(payload_t) const;
    res     likeds(result_t);
  end-pi;

  dcl-ds charge likeds(charge_t) inz(*likeds);
  dcl-s journalNo int(20);

  charge.txnCode = 'ATM';
  charge.title = 'ATM withdrawal';
  charge.payerField = 'accountNo';
  charge.creditGl = NX_GL_ATM_CASH;
  charge.narrative = nxJoinText('ATM': nxText(payload: 'terminalId'));
  journalNo = nxChargeAccount(ctx: payload: charge: res);
end-proc;

dcl-proc nxBillPay export;
  dcl-pi *n;
    ctx     likeds(ctx_t);
    payload likeds(payload_t) const;
    res     likeds(result_t);
  end-pi;

  dcl-ds charge likeds(charge_t) inz(*likeds);
  dcl-s billerCode like(ref_t);
  dcl-s listed int(10);
  dcl-s journalNo int(20);

  billerCode = nxRef(payload: 'billerCode');
  exec sql
    select count(*)
      into :listed
      from BILLER
     where biller_code = :billerCode;
  if not nxSqlOk(sqlstate: sqlcode: 'read biller': res);
    return;
  endif;
  if listed = 0;
    nxFail(res: NXE_BILLER_NOT_FOUND: 'billerCode');
    return;
  endif;

  charge.txnCode = 'BIL';
  charge.title = 'Bill payment to ' + billerCode;
  charge.payerField = 'fromAccountNo';
  charge.creditGl = NX_GL_BILLER;
  charge.narrative = nxJoinText(billerCode: nxText(payload: 'billReference'));
  journalNo = nxChargeAccount(ctx: payload: charge: res);
end-proc;

dcl-proc nxQrisPay export;
  dcl-pi *n;
    ctx     likeds(ctx_t);
    payload likeds(payload_t) const;
    res     likeds(result_t);
  end-pi;

  dcl-ds charge likeds(charge_t) inz(*likeds);
  dcl-s merchantId like(ref_t);
  dcl-s merchantName like(text_t);
  dcl-s journalNo int(20);

  merchantId = nxRef(payload: 'merchantId');
  exec sql
    select name
      into :merchantName
      from MERCHANT
     where merchant_id = :merchantId;
  if not nxSqlOk(sqlstate: sqlcode: 'read merchant': res);
    return;
  endif;
  if sqlcode = 100;
    nxFail(res: NXE_MERCHANT_NOT_FOUND: 'merchantId');
    return;
  endif;
  if not nxReadRail('QRIS': charge.rail: res);
    return;
  endif;

  charge.txnCode = 'QRP';
  charge.title = 'QRIS payment to ' + merchantId;
  charge.payerField = 'fromAccountNo';
  charge.creditGl = charge.rail.settlementGl;
  charge.narrative = nxJoinText(merchantId: merchantName);
  journalNo = nxChargeAccount(ctx: payload: charge: res);
end-proc;

dcl-proc nxChargeAccount export;
  dcl-pi *n int(20);
    ctx     likeds(ctx_t) const;
    payload likeds(payload_t) const;
    charge  likeds(charge_t) const;
    res     likeds(result_t);
  end-pi;

  dcl-ds payer likeds(account_t);
  dcl-ds terms likeds(terms_t) inz(*likeds);
  dcl-ds draft likeds(draft_t);
  dcl-s amount like(money_t);
  dcl-s fee like(money_t);

  amount = nxAmount(payload: 'amount');
  if not nxLoadAccount(nxRef(payload: charge.payerField): charge.payerField: payer: res)
     or not nxCheckDebit(payer: charge.payerField: res);
    return 0;
  endif;
  if payer.currency <> NX_IDR;
    nxFail(res: NXE_CURRENCY_MISMATCH: charge.payerField);
    return 0;
  endif;
  if not nxCheckScale(payload: 'amount': payer.postingScale: res);
    return 0;
  endif;
  if charge.rail.code <> ''
     and (amount < charge.rail.minAmount or amount > charge.rail.maxAmount);
    nxFail(res: NXE_RAIL_AMOUNT_RANGE: 'amount');
    return 0;
  endif;
  if not nxCheckLimits(ctx: payer: amount: 'amount': res);
    return 0;
  endif;
  fee = charge.fee + nxFee(ctx.operation: NX_IDR: res);
  if res.errorSymbol <> '' or res.retry
     or not nxCheckFunds(payer: amount + fee: 'amount': res);
    return 0;
  endif;

  terms.hasAmount = *on;
  terms.amount = amount;
  terms.currency = NX_IDR;
  terms.originBranch = nxOriginBranch(ctx: payer.branchCode);
  terms.summary = charge.title + ', ' + nxMoneyText(amount) + ' ' + NX_IDR + ' from '
                + payer.accountNo;
  if not nxAuthorise(ctx: payload: terms: res);
    return 0;
  endif;

  nxDraftOpen(draft: charge.txnCode: terms.originBranch: charge.narrative);
  nxDraftAccount(draft: payer: NX_DEBIT: amount);
  nxDraftGl(draft: NX_CENTRAL: charge.creditGl: NX_IDR: NX_CREDIT: amount);
  nxDraftAccount(draft: payer: NX_DEBIT: fee);
  nxDraftGl(draft: payer.branchCode: NX_GL_FEE: NX_IDR: NX_CREDIT: fee);
  if not nxUseLimit(ctx: payer: amount: res);
    return 0;
  endif;
  return nxPost(ctx: draft: res);
end-proc;

dcl-proc nxReadRail export;
  dcl-pi *n ind;
    code like(ref_t) const;
    rail likeds(rail_t);
    res  likeds(result_t);
  end-pi;

  dcl-ds found likeds(rail_t) inz(*likeds);

  exec sql
    select code, settlement_gl, min_amount, max_amount, fee
      into :found.code, :found.settlementGl, :found.minAmount, :found.maxAmount, :found.fee
      from RAIL
     where code = :code;
  if not nxSqlOk(sqlstate: sqlcode: 'read rail': res);
    return *off;
  endif;
  if sqlcode = 100;
    nxFail(res: NXE_INTERNAL_ERROR: '': 'The rail is not in the catalogue.');
    return *off;
  endif;
  rail = found;
  return *on;
end-proc;

dcl-proc nxJoinText export;
  dcl-pi *n like(text_t);
    first  like(text_t) const;
    second like(text_t) const;
  end-pi;

  dcl-c SEPARATOR ' - ';

  if %len(first) + %len(SEPARATOR) + %len(second) > %len(second: *max);
    return second;
  endif;
  return first + SEPARATOR + second;
end-proc;

dcl-proc nxVaPay export;
  dcl-pi *n;
    ctx     likeds(ctx_t);
    payload likeds(payload_t) const;
    res     likeds(result_t);
  end-pi;

  dcl-ds debited likeds(account_t);
  dcl-ds credited likeds(account_t);
  dcl-ds movement likeds(movement_t) inz(*likeds);
  dcl-s vaNo like(ref_t);
  dcl-s targetNo varchar(12);

  // The first read only tells which account to lock. The lock of that account protects its virtual
  // accounts, so the second read decides.
  vaNo = nxRef(payload: 'vaNo');
  if not findVirtualAccount(vaNo: targetNo: res)
     or not nxLoadPair(nxRef(payload: 'fromAccountNo'): 'fromAccountNo': targetNo: 'vaNo':
                       debited: credited: res)
     or not findVirtualAccount(vaNo: targetNo: res);
    return;
  endif;
  movement.txnCode = 'VAP';
  movement.title = 'Virtual account payment';
  movement.creditField = 'vaNo';
  movement.narrative = 'Virtual account ' + vaNo;
  nxMovePair(ctx: payload: movement: debited: credited: res);
end-proc;

// Finds the account behind an active virtual account.
dcl-proc findVirtualAccount;
  dcl-pi *n ind;
    vaNo      like(ref_t) const;
    accountNo varchar(12);
    res       likeds(result_t);
  end-pi;

  exec sql
    select account_no
      into :accountNo
      from VIRTUAL_ACCOUNT
     where va_no = :vaNo
       and status = 'ACTIVE';
  if not nxSqlOk(sqlstate: sqlcode: 'read virtual account': res);
    return *off;
  endif;
  if sqlcode = 100;
    nxFail(res: NXE_VA_NOT_FOUND: 'vaNo');
    return *off;
  endif;
  return *on;
end-proc;

dcl-proc nxPayroll export;
  dcl-pi *n;
    ctx     likeds(ctx_t);
    payload likeds(payload_t) const;
    res     likeds(result_t);
  end-pi;

  dcl-ds payer likeds(account_t);
  dcl-ds terms likeds(terms_t) inz(*likeds);
  dcl-ds draft likeds(draft_t);
  dcl-s payerNo like(ref_t);
  dcl-s total like(money_t);
  dcl-s fee like(money_t);
  dcl-s journalNo int(20);

  payerNo = nxRef(payload: 'fromAccountNo');
  if not lockPayrollAccounts(payerNo: payload: res)
     or not nxLoadAccount(payerNo: 'fromAccountNo': payer: res)
     or not nxCheckDebit(payer: 'fromAccountNo': res);
    return;
  endif;

  total = payrollTotal(payload);
  terms.originBranch = nxOriginBranch(ctx: payer.branchCode);
  nxDraftOpen(draft: 'PAY': terms.originBranch: nxText(payload: 'batchName'));
  nxDraftAccount(draft: payer: NX_DEBIT: total);
  if not draftCredits(payload: payer: draft: res);
    return;
  endif;
  fee = nxFee('PAYROLL_LINE': payer.currency: res) * payload.rowCount;
  if res.errorSymbol <> '' or res.retry
     or not nxCheckFunds(payer: total + fee: 'fromAccountNo': res);
    return;
  endif;

  terms.hasAmount = *on;
  terms.amount = total;
  terms.currency = payer.currency;
  terms.summary = 'Payroll of ' + %char(payload.rowCount) + ' credits, ' + nxMoneyText(total) + ' '
                + payer.currency + ' from ' + payer.accountNo;
  if not nxAuthorise(ctx: payload: terms: res);
    return;
  endif;

  nxDraftAccount(draft: payer: NX_DEBIT: fee);
  nxDraftGl(draft: payer.branchCode: NX_GL_FEE: payer.currency: NX_CREDIT: fee);
  // Payroll is a staff operation. Channel limits do not apply, so no usage is recorded.
  journalNo = nxPost(ctx: draft: res);
end-proc;

dcl-proc lockPayrollAccounts;
  dcl-pi *n ind;
    payerNo like(ref_t) const;
    payload likeds(payload_t) const;
    res     likeds(result_t);
  end-pi;

  dcl-s accountNos like(ref_t) dim(NX_MAX_ACCOUNTS);
  dcl-s rowNo int(10);

  for rowNo = 1 to payload.rowCount;
    accountNos(rowNo) = payload.rows(rowNo).accountNo;
  endfor;
  accountNos(payload.rowCount + 1) = payerNo;
  return nxLockAccountList(accountNos: payload.rowCount + 1: res);
end-proc;

dcl-proc payrollTotal;
  dcl-pi *n like(money_t);
    payload likeds(payload_t) const;
  end-pi;

  dcl-s rowNo int(10);
  dcl-s total like(money_t);

  for rowNo = 1 to payload.rowCount;
    total += payload.rows(rowNo).amount;
  endfor;
  return total;
end-proc;

// Checks the lines in payload order and adds a credit for each. The first failing line refuses the
// whole payroll.
dcl-proc draftCredits;
  dcl-pi *n ind;
    payload likeds(payload_t) const;
    payer   likeds(account_t) const;
    draft   likeds(draft_t);
    res     likeds(result_t);
  end-pi;

  dcl-ds credited likeds(account_t);
  dcl-s rowNo int(10);

  for rowNo = 1 to payload.rowCount;
    if not nxLoadAccount(payload.rows(rowNo).accountNo: 'lines.accountNo': credited: res)
       or not checkLine(payload.rows(rowNo): payer: credited: res);
      if res.errorDetail = '';
        res.errorDetail = 'Line ' + %char(rowNo) + '.';
      endif;
      return *off;
    endif;
    nxDraftAccount(draft: credited: NX_CREDIT: payload.rows(rowNo).amount);
  endfor;
  return *on;
end-proc;

dcl-proc checkLine;
  dcl-pi *n ind;
    line     likeds(row_t) const;
    payer    likeds(account_t) const;
    credited likeds(account_t) const;
    res      likeds(result_t);
  end-pi;

  if credited.accountNo = payer.accountNo;
    nxFail(res: NXE_SAME_ACCOUNT: 'lines.accountNo');
    return *off;
  endif;
  if not nxCheckCredit(credited: 'lines.accountNo': res);
    return *off;
  endif;
  if credited.currency <> payer.currency;
    nxFail(res: NXE_CURRENCY_MISMATCH: 'lines.accountNo');
    return *off;
  endif;
  if line.decimals > payer.postingScale;
    nxFail(res: NXE_AMOUNT_SCALE: 'lines.amount');
    return *off;
  endif;
  return *on;
end-proc;
