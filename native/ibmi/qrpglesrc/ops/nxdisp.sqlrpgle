**free
ctl-opt nomain
        datfmt(*iso)
        decedit('0.')
        reqprexp(*require)
        option(*srcstmt: *nodebugio)
        text('Nexus400 operation dispatcher');

/include 'qrpgleref/nxops.rpgleinc'

exec sql set option commit = *cs, naming = *sql, datfmt = *iso, closqlcsr = *endactgrp;

dcl-proc nxDispatch export;
  dcl-pi *n;
    ctx     likeds(ctx_t);
    payload likeds(payload_t) const;
    res     likeds(result_t);
  end-pi;

  monitor;
    dispatch(ctx: payload: res);
  on-error *all;
    nxFail(res: NXE_INTERNAL_ERROR);
    nxLog('Unexpected status ' + %char(%status()) + ' in ' + ctx.operation);
  endmon;
  // An operation that forgets to set an outcome must not look like a success.
  if res.status = '' and res.errorSymbol = '' and not res.retry;
    nxFail(res: NXE_INTERNAL_ERROR: '': 'The operation gave no outcome.');
  endif;
end-proc;

dcl-proc dispatch;
  dcl-pi *n;
    ctx     likeds(ctx_t);
    payload likeds(payload_t) const;
    res     likeds(result_t);
  end-pi;

  select;
    when ctx.operation = 'CIF_CREATE';
      nxCifCreate(ctx: payload: res);
    when ctx.operation = 'CIF_UPDATE';
      nxCifUpdate(ctx: payload: res);
    when ctx.operation = 'ACCOUNT_OPEN';
      nxAcctOpen(ctx: payload: res);
    when ctx.operation = 'ACCOUNT_RESTRICT';
      nxAcctRestrict(ctx: payload: res);
    when ctx.operation = 'ACCOUNT_REACTIVATE';
      nxAcctReactivate(ctx: payload: res);
    when ctx.operation = 'ACCOUNT_CLOSE';
      nxAcctClose(ctx: payload: res);
    when ctx.operation = 'HOLD_PLACE';
      nxHoldPlace(ctx: payload: res);
    when ctx.operation = 'HOLD_RELEASE';
      nxHoldRelease(ctx: payload: res);
    when ctx.operation = 'VA_OPEN';
      nxVaOpen(ctx: payload: res);
    when ctx.operation = 'VA_CLOSE';
      nxVaClose(ctx: payload: res);
    when ctx.operation = 'TILL_OPEN';
      nxTillOpen(ctx: payload: res);
    when ctx.operation = 'TILL_CLOSE';
      nxTillClose(ctx: payload: res);
    when ctx.operation = 'CASH_DEPOSIT';
      nxCashDeposit(ctx: payload: res);
    when ctx.operation = 'CASH_WITHDRAWAL';
      nxCashWithdraw(ctx: payload: res);
    when ctx.operation = 'ATM_WITHDRAWAL';
      nxAtmWithdraw(ctx: payload: res);
    when ctx.operation = 'TRANSFER_INTERNAL';
      nxTransfer(ctx: payload: res);
    when ctx.operation = 'REVERSAL';
      nxReverse(ctx: payload: res);
    when ctx.operation = 'VA_PAYMENT';
      nxVaPay(ctx: payload: res);
    when ctx.operation = 'BILL_PAYMENT';
      nxBillPay(ctx: payload: res);
    when ctx.operation = 'PAYROLL_BATCH';
      nxPayroll(ctx: payload: res);
    when ctx.operation = 'QRIS_PAYMENT';
      nxQrisPay(ctx: payload: res);
    when ctx.operation = 'EXTERNAL_TRANSFER';
      nxRailOut(ctx: payload: res);
    when ctx.operation = 'ORDER_RESOLVE';
      nxRailResolve(ctx: payload: res);
    when ctx.operation = 'INCOMING_CREDIT';
      nxRailIn(ctx: payload: res);
    when ctx.operation = 'SUSPENSE_RESOLVE';
      nxSuspResolve(ctx: payload: res);
    when ctx.operation = 'TD_OPEN';
      nxTdOpen(ctx: payload: res);
    when ctx.operation = 'TD_BREAK';
      nxTdBreak(ctx: payload: res);
    when ctx.operation = 'TD_INSTRUCTION';
      nxTdInstruct(ctx: payload: res);
    when ctx.operation = 'LOAN_ORIGINATE';
      nxLoanOpen(ctx: payload: res);
    when ctx.operation = 'LOAN_REPAY';
      nxLoanRepay(ctx: payload: res);
    when ctx.operation = 'LOAN_PAYOFF';
      nxLoanPayoff(ctx: payload: res);
    when ctx.operation = 'FX_DEAL';
      nxFxDeal(ctx: payload: res);
    when ctx.operation = 'FX_RATE_SET';
      nxFxRateSet(ctx: payload: res);
    when ctx.operation = 'GL_JOURNAL';
      nxGlJournal(ctx: payload: res);
    when ctx.operation = 'RECONCILE';
      nxReconcile(ctx: payload: res);
    when ctx.operation = 'EXCEPTION_RESOLVE';
      nxExcResolve(ctx: payload: res);
    when ctx.operation = 'RISK_DISPOSITION';
      nxRiskDispose(ctx: payload: res);
    when ctx.operation = 'PARAMETER_UPDATE';
      nxParmUpdate(ctx: payload: res);
    when ctx.operation = 'APPROVE';
      nxApprove(ctx: payload: res);
    when ctx.operation = 'REJECT';
      nxReject(ctx: payload: res);
    other;
      nxFail(res: NXE_NATIVE_OPERATION_UNSUPPORTED);
  endsl;
end-proc;

dcl-proc nxFollowUp export;
  dcl-pi *n;
    ctx    likeds(ctx_t) const;
    answer likeds(railAnswer_t) const;
    res    likeds(result_t);
  end-pi;

  monitor;
    if ctx.operation = 'EXTERNAL_TRANSFER' or ctx.operation = 'APPROVE';
      nxRailAnswer(ctx: answer: res);
      // The answer replaces the members of the result, and an approval has one of its own.
      if ctx.operation = 'APPROVE' and res.errorSymbol = '' and not res.retry;
        nxAddDetail(res: 'approvalStatus': 'APPROVED');
      endif;
    else;
      nxFail(res: NXE_INTERNAL_ERROR: '': 'No follow-up work is known.');
    endif;
  on-error *all;
    nxFail(res: NXE_INTERNAL_ERROR);
    nxLog('Unexpected status ' + %char(%status()) + ' in follow-up of ' + ctx.operation);
  endmon;
end-proc;
