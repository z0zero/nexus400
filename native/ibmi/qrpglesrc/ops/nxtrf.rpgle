**free
ctl-opt nomain
        datfmt(*iso)
        decedit('0.')
        reqprexp(*require)
        option(*srcstmt: *nodebugio)
        text('Nexus400 internal transfer');

/include 'qrpgleref/nxopsint.rpgleinc'

dcl-proc nxTransfer export;
  dcl-pi *n;
    ctx     likeds(ctx_t);
    payload likeds(payload_t) const;
    res     likeds(result_t);
  end-pi;

  dcl-ds debited likeds(account_t);
  dcl-ds credited likeds(account_t);
  dcl-ds movement likeds(movement_t) inz(*likeds);

  if not nxLoadPair(nxRef(payload: 'fromAccountNo'): 'fromAccountNo':
                    nxRef(payload: 'toAccountNo'): 'toAccountNo': debited: credited: res);
    return;
  endif;
  movement.txnCode = 'TRF';
  movement.title = 'Transfer';
  movement.creditField = 'toAccountNo';
  movement.narrative = nxText(payload: 'narrative');
  nxMovePair(ctx: payload: movement: debited: credited: res);
end-proc;

dcl-proc nxMovePair export;
  dcl-pi *n;
    ctx      likeds(ctx_t) const;
    payload  likeds(payload_t) const;
    movement likeds(movement_t) const;
    debited  likeds(account_t) const;
    credited likeds(account_t) const;
    res      likeds(result_t);
  end-pi;

  dcl-ds terms likeds(terms_t) inz(*likeds);
  dcl-ds draft likeds(draft_t);
  dcl-s amount like(money_t);
  dcl-s fee like(money_t);
  dcl-s journalNo int(20);

  if not nxCheckDebit(debited: 'fromAccountNo': res)
     or not nxCheckCredit(credited: movement.creditField: res);
    return;
  endif;
  if debited.currency <> credited.currency;
    nxFail(res: NXE_CURRENCY_MISMATCH: movement.creditField);
    return;
  endif;

  amount = nxAmount(payload: 'amount');
  if not nxCheckScale(payload: 'amount': debited.postingScale: res)
     or not nxCheckLimits(ctx: debited: amount: 'amount': res);
    return;
  endif;
  fee = nxFee(ctx.operation: debited.currency: res);
  if res.errorSymbol <> '' or res.retry
     or not nxCheckFunds(debited: amount + fee: 'amount': res);
    return;
  endif;

  terms.hasAmount = *on;
  terms.amount = amount;
  terms.currency = debited.currency;
  terms.originBranch = nxOriginBranch(ctx: debited.branchCode);
  terms.summary = movement.title + ' ' + nxMoneyText(amount) + ' ' + debited.currency + ' from '
                + debited.accountNo + ' to ' + credited.accountNo;
  if not nxAuthorise(ctx: payload: terms: res);
    return;
  endif;

  nxDraftOpen(draft: movement.txnCode: terms.originBranch: movement.narrative);
  nxDraftAccount(draft: debited: NX_DEBIT: amount);
  nxDraftAccount(draft: credited: NX_CREDIT: amount);
  nxDraftAccount(draft: debited: NX_DEBIT: fee);
  nxDraftGl(draft: debited.branchCode: NX_GL_FEE: debited.currency: NX_CREDIT: fee);
  if nxUseLimit(ctx: debited: amount: res);
    journalNo = nxPost(ctx: draft: res);
  endif;
end-proc;
