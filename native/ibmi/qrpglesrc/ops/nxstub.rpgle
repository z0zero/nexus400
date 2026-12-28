**free
ctl-opt nomain
        datfmt(*iso)
        decedit('0.')
        reqprexp(*require)
        option(*srcstmt: *nodebugio)
        text('Nexus400 operations not implemented');

/include 'qrpgleref/nxops.rpgleinc'

// Operations without a native implementation answer visibly instead of falling back to another
// engine. Move a procedure out of this module when its real one exists.

dcl-proc nxCifCreate export;
  dcl-pi *n;
    ctx     likeds(ctx_t);
    payload likeds(payload_t) const;
    res     likeds(result_t);
  end-pi;

  nxFail(res: NXE_NATIVE_OPERATION_UNSUPPORTED);
end-proc;

dcl-proc nxCifUpdate export;
  dcl-pi *n;
    ctx     likeds(ctx_t);
    payload likeds(payload_t) const;
    res     likeds(result_t);
  end-pi;

  nxFail(res: NXE_NATIVE_OPERATION_UNSUPPORTED);
end-proc;

dcl-proc nxAcctOpen export;
  dcl-pi *n;
    ctx     likeds(ctx_t);
    payload likeds(payload_t) const;
    res     likeds(result_t);
  end-pi;

  nxFail(res: NXE_NATIVE_OPERATION_UNSUPPORTED);
end-proc;

dcl-proc nxAcctRestrict export;
  dcl-pi *n;
    ctx     likeds(ctx_t);
    payload likeds(payload_t) const;
    res     likeds(result_t);
  end-pi;

  nxFail(res: NXE_NATIVE_OPERATION_UNSUPPORTED);
end-proc;

dcl-proc nxAcctReactivate export;
  dcl-pi *n;
    ctx     likeds(ctx_t);
    payload likeds(payload_t) const;
    res     likeds(result_t);
  end-pi;

  nxFail(res: NXE_NATIVE_OPERATION_UNSUPPORTED);
end-proc;

dcl-proc nxAcctClose export;
  dcl-pi *n;
    ctx     likeds(ctx_t);
    payload likeds(payload_t) const;
    res     likeds(result_t);
  end-pi;

  nxFail(res: NXE_NATIVE_OPERATION_UNSUPPORTED);
end-proc;

dcl-proc nxHoldPlace export;
  dcl-pi *n;
    ctx     likeds(ctx_t);
    payload likeds(payload_t) const;
    res     likeds(result_t);
  end-pi;

  nxFail(res: NXE_NATIVE_OPERATION_UNSUPPORTED);
end-proc;

dcl-proc nxHoldRelease export;
  dcl-pi *n;
    ctx     likeds(ctx_t);
    payload likeds(payload_t) const;
    res     likeds(result_t);
  end-pi;

  nxFail(res: NXE_NATIVE_OPERATION_UNSUPPORTED);
end-proc;

dcl-proc nxVaOpen export;
  dcl-pi *n;
    ctx     likeds(ctx_t);
    payload likeds(payload_t) const;
    res     likeds(result_t);
  end-pi;

  nxFail(res: NXE_NATIVE_OPERATION_UNSUPPORTED);
end-proc;

dcl-proc nxVaClose export;
  dcl-pi *n;
    ctx     likeds(ctx_t);
    payload likeds(payload_t) const;
    res     likeds(result_t);
  end-pi;

  nxFail(res: NXE_NATIVE_OPERATION_UNSUPPORTED);
end-proc;

dcl-proc nxAtmWithdraw export;
  dcl-pi *n;
    ctx     likeds(ctx_t);
    payload likeds(payload_t) const;
    res     likeds(result_t);
  end-pi;

  nxFail(res: NXE_NATIVE_OPERATION_UNSUPPORTED);
end-proc;

dcl-proc nxVaPay export;
  dcl-pi *n;
    ctx     likeds(ctx_t);
    payload likeds(payload_t) const;
    res     likeds(result_t);
  end-pi;

  nxFail(res: NXE_NATIVE_OPERATION_UNSUPPORTED);
end-proc;

dcl-proc nxBillPay export;
  dcl-pi *n;
    ctx     likeds(ctx_t);
    payload likeds(payload_t) const;
    res     likeds(result_t);
  end-pi;

  nxFail(res: NXE_NATIVE_OPERATION_UNSUPPORTED);
end-proc;

dcl-proc nxPayroll export;
  dcl-pi *n;
    ctx     likeds(ctx_t);
    payload likeds(payload_t) const;
    res     likeds(result_t);
  end-pi;

  nxFail(res: NXE_NATIVE_OPERATION_UNSUPPORTED);
end-proc;

dcl-proc nxQrisPay export;
  dcl-pi *n;
    ctx     likeds(ctx_t);
    payload likeds(payload_t) const;
    res     likeds(result_t);
  end-pi;

  nxFail(res: NXE_NATIVE_OPERATION_UNSUPPORTED);
end-proc;

dcl-proc nxRailOut export;
  dcl-pi *n;
    ctx     likeds(ctx_t);
    payload likeds(payload_t) const;
    res     likeds(result_t);
  end-pi;

  nxFail(res: NXE_NATIVE_OPERATION_UNSUPPORTED);
end-proc;

dcl-proc nxRailResolve export;
  dcl-pi *n;
    ctx     likeds(ctx_t);
    payload likeds(payload_t) const;
    res     likeds(result_t);
  end-pi;

  nxFail(res: NXE_NATIVE_OPERATION_UNSUPPORTED);
end-proc;

dcl-proc nxRailIn export;
  dcl-pi *n;
    ctx     likeds(ctx_t);
    payload likeds(payload_t) const;
    res     likeds(result_t);
  end-pi;

  nxFail(res: NXE_NATIVE_OPERATION_UNSUPPORTED);
end-proc;

dcl-proc nxSuspResolve export;
  dcl-pi *n;
    ctx     likeds(ctx_t);
    payload likeds(payload_t) const;
    res     likeds(result_t);
  end-pi;

  nxFail(res: NXE_NATIVE_OPERATION_UNSUPPORTED);
end-proc;

dcl-proc nxTdOpen export;
  dcl-pi *n;
    ctx     likeds(ctx_t);
    payload likeds(payload_t) const;
    res     likeds(result_t);
  end-pi;

  nxFail(res: NXE_NATIVE_OPERATION_UNSUPPORTED);
end-proc;

dcl-proc nxTdBreak export;
  dcl-pi *n;
    ctx     likeds(ctx_t);
    payload likeds(payload_t) const;
    res     likeds(result_t);
  end-pi;

  nxFail(res: NXE_NATIVE_OPERATION_UNSUPPORTED);
end-proc;

dcl-proc nxTdInstruct export;
  dcl-pi *n;
    ctx     likeds(ctx_t);
    payload likeds(payload_t) const;
    res     likeds(result_t);
  end-pi;

  nxFail(res: NXE_NATIVE_OPERATION_UNSUPPORTED);
end-proc;

dcl-proc nxLoanOpen export;
  dcl-pi *n;
    ctx     likeds(ctx_t);
    payload likeds(payload_t) const;
    res     likeds(result_t);
  end-pi;

  nxFail(res: NXE_NATIVE_OPERATION_UNSUPPORTED);
end-proc;

dcl-proc nxLoanRepay export;
  dcl-pi *n;
    ctx     likeds(ctx_t);
    payload likeds(payload_t) const;
    res     likeds(result_t);
  end-pi;

  nxFail(res: NXE_NATIVE_OPERATION_UNSUPPORTED);
end-proc;

dcl-proc nxLoanPayoff export;
  dcl-pi *n;
    ctx     likeds(ctx_t);
    payload likeds(payload_t) const;
    res     likeds(result_t);
  end-pi;

  nxFail(res: NXE_NATIVE_OPERATION_UNSUPPORTED);
end-proc;

dcl-proc nxFxDeal export;
  dcl-pi *n;
    ctx     likeds(ctx_t);
    payload likeds(payload_t) const;
    res     likeds(result_t);
  end-pi;

  nxFail(res: NXE_NATIVE_OPERATION_UNSUPPORTED);
end-proc;

dcl-proc nxFxRateSet export;
  dcl-pi *n;
    ctx     likeds(ctx_t);
    payload likeds(payload_t) const;
    res     likeds(result_t);
  end-pi;

  nxFail(res: NXE_NATIVE_OPERATION_UNSUPPORTED);
end-proc;

dcl-proc nxGlJournal export;
  dcl-pi *n;
    ctx     likeds(ctx_t);
    payload likeds(payload_t) const;
    res     likeds(result_t);
  end-pi;

  nxFail(res: NXE_NATIVE_OPERATION_UNSUPPORTED);
end-proc;

dcl-proc nxExcResolve export;
  dcl-pi *n;
    ctx     likeds(ctx_t);
    payload likeds(payload_t) const;
    res     likeds(result_t);
  end-pi;

  nxFail(res: NXE_NATIVE_OPERATION_UNSUPPORTED);
end-proc;

dcl-proc nxRiskDispose export;
  dcl-pi *n;
    ctx     likeds(ctx_t);
    payload likeds(payload_t) const;
    res     likeds(result_t);
  end-pi;

  nxFail(res: NXE_NATIVE_OPERATION_UNSUPPORTED);
end-proc;

dcl-proc nxParmUpdate export;
  dcl-pi *n;
    ctx     likeds(ctx_t);
    payload likeds(payload_t) const;
    res     likeds(result_t);
  end-pi;

  nxFail(res: NXE_NATIVE_OPERATION_UNSUPPORTED);
end-proc;

dcl-proc nxRailAnswer export;
  dcl-pi *n;
    ctx likeds(ctx_t);
    res likeds(result_t);
  end-pi;

  nxFail(res: NXE_NATIVE_OPERATION_UNSUPPORTED);
end-proc;
