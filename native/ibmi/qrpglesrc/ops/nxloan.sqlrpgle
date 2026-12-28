**free
ctl-opt nomain
        datfmt(*iso)
        decedit('0.')
        reqprexp(*require)
        option(*srcstmt: *nodebugio)
        text('Nexus400 loans');

/include 'qrpgleref/nxopsint.rpgleinc'
/include 'qrpgleref/nxrules.rpgleinc'

// What a new loan will look like, before it has an account number.
dcl-ds plan_t qualified template inz;
  principal   packed(19: 2);
  termMonths  int(10);
  payment     packed(19: 2);
  instalments likeds(nxrInstalment_t) dim(NXR_MAX_INSTALMENTS);
end-ds;

exec sql set option commit = *cs, naming = *sql, datfmt = *iso, closqlcsr = *endactgrp;

dcl-proc nxLoanOpen export;
  dcl-pi *n;
    ctx     likeds(ctx_t);
    payload likeds(payload_t) const;
    res     likeds(result_t);
  end-pi;

  dcl-ds product likeds(product_t);
  dcl-ds settlement likeds(account_t);
  dcl-ds account likeds(account_t);
  dcl-ds plan likeds(plan_t) inz(*likeds);
  dcl-ds terms likeds(terms_t);
  dcl-ds draft likeds(draft_t);
  dcl-s cifNo like(ref_t);
  dcl-s settlementNo like(ref_t);
  dcl-s fee like(money_t);

  cifNo = nxRef(payload: 'cifNo');
  settlementNo = nxRef(payload: 'settlementAccountNo');
  // The account lock comes before the customer lock, although the customer is judged first.
  if not nxLockAccounts(settlementNo: '': res)
     or not nxCheckCustomer(cifNo: 'cifNo': res)
     or not nxFindProduct(nxRef(payload: 'productCode'): NX_IDR: product: res);
    return;
  endif;
  if product.kind <> 'LOAN';
    nxFail(res: NXE_PRODUCT_NOT_ELIGIBLE: 'productCode');
    return;
  endif;
  if not loadSettlement(settlementNo: cifNo: settlement: res)
     or not planLoan(ctx: payload: product: plan: res)
     or not nxCheckBranch(ctx: settlement.branchCode: 'settlementAccountNo': res);
    return;
  endif;

  terms = rupiahTerms(ctx: settlement: plan.principal
                      : 'Loan ' + product.code + ' of ' + nxMoneyText(plan.principal) + ' IDR over '
                      + %char(plan.termMonths) + ' months to ' + settlement.accountNo);
  if not nxAuthorise(ctx: payload: terms: res)
     or not nxOpenAccountRow(ctx: cifNo: product.code: NX_IDR: settlement.branchCode: account: res)
     or not insertLoan(ctx: account.accountNo: settlement.accountNo: product: plan: res);
    return;
  endif;

  fee = nxProvisionFee(plan.principal: product.provisionFeeRate: settlement.postingScale);
  nxDraftOpen(draft: 'LND': terms.originBranch: '');
  nxDraftAccount(draft: account: NX_DEBIT: plan.principal);
  nxDraftAccount(draft: settlement: NX_CREDIT: plan.principal);
  nxDraftAccount(draft: settlement: NX_DEBIT: fee);
  nxDraftGl(draft: settlement.branchCode: NX_GL_FEE: NX_IDR: NX_CREDIT: fee);
  if nxPost(ctx: draft: res) > 0;
    nxAddDetail(res: 'accountNo': account.accountNo);
  endif;
end-proc;

// The account that receives the loan and later pays the instalments.
dcl-proc loadSettlement;
  dcl-pi *n ind;
    accountNo  like(ref_t) const;
    cifNo      like(ref_t) const;
    settlement likeds(account_t);
    res        likeds(result_t);
  end-pi;

  dcl-s ownerNo like(ref_t);

  // The borrower is locked already. NXLOADACCOUNT reads the customer of the account too, and a
  // second customer could be the borrower of a request that waits for this one.
  exec sql
    select cif_no
      into :ownerNo
      from ACCOUNT
     where account_no = :accountNo;
  if not nxSqlOk(sqlstate: sqlcode: 'read owner of account': res);
    return *off;
  endif;
  if sqlcode <> 100 and ownerNo <> cifNo;
    nxFail(res: NXE_PRODUCT_NOT_ELIGIBLE: 'settlementAccountNo'
           : 'The account belongs to another customer.');
    return *off;
  endif;
  if not nxLoadAccount(accountNo: 'settlementAccountNo': settlement: res)
     or not nxCheckCredit(settlement: 'settlementAccountNo': res)
     or not nxCheckUsable(settlement: 'DEBIT': 'settlementAccountNo': res);
    return *off;
  endif;
  if settlement.currency <> NX_IDR;
    nxFail(res: NXE_CURRENCY_MISMATCH: 'settlementAccountNo');
    return *off;
  endif;
  return *on;
end-proc;

dcl-proc planLoan;
  dcl-pi *n ind;
    ctx     likeds(ctx_t) const;
    payload likeds(payload_t) const;
    product likeds(product_t) const;
    plan    likeds(plan_t);
    res     likeds(result_t);
  end-pi;

  dcl-s scale int(10);

  scale = nxPostingScale(NX_IDR);
  if not nxCheckScale(payload: 'principal': scale: res);
    return *off;
  endif;
  plan.principal = nxAmount(payload: 'principal');
  if plan.principal < product.minPrincipal or plan.principal > product.maxPrincipal;
    nxFail(res: NXE_LOAN_TERMS_INVALID: 'principal');
    return *off;
  endif;
  plan.termMonths = nxNumber(payload: 'termMonths');
  if plan.termMonths < product.minTermMonths or plan.termMonths > product.maxTermMonths
     or nxBuildSchedule(plan.principal: product.rate: plan.termMonths: ctx.businessDate: scale
                        : plan.instalments: plan.payment) = 0;
    nxFail(res: NXE_LOAN_TERMS_INVALID: 'termMonths');
    return *off;
  endif;
  return *on;
end-proc;

// The rates are copied, so a later change of the product does not touch a running loan.
dcl-proc insertLoan;
  dcl-pi *n ind;
    ctx          likeds(ctx_t) const;
    accountNo    varchar(12) const;
    settlementNo varchar(12) const;
    product      likeds(product_t) const;
    plan         likeds(plan_t) const;
    res          likeds(result_t);
  end-pi;

  dcl-ds instalment likeds(nxrInstalment_t);
  dcl-s index int(10);

  exec sql
    insert into LOAN
           (account_no, settlement_account_no, principal, rate, penalty_rate, term_months,
            start_date, payment)
    values (:accountNo, :settlementNo, :plan.principal, :product.rate, :product.penaltyRate,
            :plan.termMonths, :ctx.businessDate, :plan.payment);
  if not nxSqlOk(sqlstate: sqlcode: 'insert loan': res);
    return *off;
  endif;
  for index = 1 to plan.termMonths;
    instalment = plan.instalments(index);
    exec sql
      insert into LOAN_INSTALMENT (account_no, instalment_no, due_date, principal, interest)
      values (:accountNo, :instalment.number, :instalment.dueDate, :instalment.principal,
              :instalment.interest);
    if not nxSqlOk(sqlstate: sqlcode: 'insert instalment': res);
      return *off;
    endif;
  endfor;
  return *on;
end-proc;

dcl-proc nxLoanRepay export;
  dcl-pi *n;
    ctx     likeds(ctx_t);
    payload likeds(payload_t) const;
    res     likeds(result_t);
  end-pi;

  dcl-ds account likeds(account_t);
  dcl-ds loan likeds(loan_t);
  dcl-ds source likeds(account_t);
  dcl-ds oldest likeds(instalment_t);
  dcl-ds terms likeds(terms_t);
  dcl-s collected ind;

  if not lockLoan(ctx: payload: account: loan: res);
    return;
  endif;
  if loan.dueCount = 0;
    nxFail(res: NXE_NO_INSTALMENT_DUE: 'loanAccountNo');
    return;
  endif;
  oldest = loan.due(1);
  if not loadPayer(payload: oldest.total: source: res);
    return;
  endif;

  terms = rupiahTerms(ctx: source: oldest.total
                      : 'Instalment ' + %char(oldest.number) + ' of loan ' + account.accountNo
                      + ', ' + nxMoneyText(oldest.total) + ' IDR from ' + source.accountNo);
  if nxAuthorise(ctx: payload: terms: res);
    collected = nxCollectInstalment(ctx: account: source: oldest: terms.originBranch: res);
  endif;
end-proc;

dcl-proc nxLoanPayoff export;
  dcl-pi *n;
    ctx     likeds(ctx_t);
    payload likeds(payload_t) const;
    res     likeds(result_t);
  end-pi;

  dcl-ds account likeds(account_t);
  dcl-ds loan likeds(loan_t);
  dcl-ds source likeds(account_t);
  dcl-ds terms likeds(terms_t);
  dcl-ds draft likeds(draft_t);
  dcl-s interestDue like(money_t);
  dcl-s penalty like(money_t);
  dcl-s accrued like(money_t);
  dcl-s total like(money_t);
  dcl-s journalNo int(20);
  dcl-s index int(10);
  dcl-s closed ind;

  if not lockLoan(ctx: payload: account: loan: res);
    return;
  endif;
  for index = 1 to loan.dueCount;
    interestDue += loan.due(index).interest;
    penalty += loan.due(index).penalty;
  endfor;
  accrued = nxPayoffAccrual(loan.scheduledPrincipal: loan.rate: loan.recognisedUpTo
                            : ctx.businessDate: account.postingScale);
  total = account.ledger + interestDue + accrued + penalty;
  if not loadPayer(payload: total: source: res);
    return;
  endif;

  terms = rupiahTerms(ctx: source: total: 'Payoff of loan ' + account.accountNo + ', '
                      + nxMoneyText(total) + ' IDR from ' + source.accountNo);
  if not nxAuthorise(ctx: payload: terms: res);
    return;
  endif;

  nxDraftOpen(draft: 'LNO': terms.originBranch: '');
  nxDraftAccount(draft: source: NX_DEBIT: total);
  nxDraftAccount(draft: account: NX_CREDIT: account.ledger);
  nxDraftGl(draft: account.branchCode: NX_GL_LOAN_INTEREST: NX_IDR: NX_CREDIT: interestDue);
  nxDraftGl(draft: account.branchCode: NX_GL_LOAN_INCOME: NX_IDR: NX_CREDIT: accrued);
  nxDraftGl(draft: account.branchCode: NX_GL_PENALTY: NX_IDR: NX_CREDIT: penalty);
  journalNo = nxPost(ctx: draft: res);
  if journalNo = 0;
    return;
  endif;
  for index = 1 to loan.dueCount;
    if not markPaid(ctx: loan.due(index): journalNo: res);
      return;
    endif;
  endfor;
  exec sql
    update LOAN_INSTALMENT
       set status = 'CANCELLED'
     where account_no = :account.accountNo
       and status = 'SCHEDULED';
  if nxSqlOk(sqlstate: sqlcode: 'cancel instalments': res);
    closed = closeIfSettled(ctx: account.accountNo: res);
  endif;
end-proc;

// Locks the loan account and the paying account and judges the loan. The payer is judged later.
dcl-proc lockLoan;
  dcl-pi *n ind;
    ctx     likeds(ctx_t) const;
    payload likeds(payload_t) const;
    account likeds(account_t);
    loan    likeds(loan_t);
    res     likeds(result_t);
  end-pi;

  dcl-s accountNo like(ref_t);

  accountNo = nxRef(payload: 'loanAccountNo');
  return nxLockAccounts(accountNo: nxRef(payload: 'fromAccountNo'): res)
         and nxLoadAccount(accountNo: 'loanAccountNo': account: res)
         and nxLoadLoan(ctx: account.accountNo: 'loanAccountNo': loan: res);
end-proc;

dcl-proc loadPayer;
  dcl-pi *n ind;
    payload likeds(payload_t) const;
    total   like(money_t) const;
    source  likeds(account_t);
    res     likeds(result_t);
  end-pi;

  if not nxLoadAccount(nxRef(payload: 'fromAccountNo'): 'fromAccountNo': source: res)
     or not nxCheckDebit(source: 'fromAccountNo': res);
    return *off;
  endif;
  if source.currency <> NX_IDR;
    nxFail(res: NXE_CURRENCY_MISMATCH: 'fromAccountNo');
    return *off;
  endif;
  return nxCheckFunds(source: total: 'fromAccountNo': res);
end-proc;

dcl-proc rupiahTerms;
  dcl-pi *n likeds(terms_t);
    ctx     likeds(ctx_t) const;
    account likeds(account_t) const;
    amount  like(money_t) const;
    summary varchar(200) const;
  end-pi;

  dcl-ds terms likeds(terms_t) inz(*likeds);

  terms.hasAmount = *on;
  terms.amount = amount;
  terms.currency = NX_IDR;
  terms.originBranch = nxOriginBranch(ctx: account.branchCode);
  terms.summary = summary;
  return terms;
end-proc;

dcl-proc nxLoadLoan export;
  dcl-pi *n ind;
    ctx       likeds(ctx_t) const;
    accountNo varchar(12) const;
    field     varchar(40) const;
    loan      likeds(loan_t);
    res       likeds(result_t);
  end-pi;

  dcl-ds found likeds(loan_t) inz(*likeds);
  dcl-ds row likeds(instalment_t) inz(*likeds);
  dcl-s status varchar(9);
  dcl-s dueDate date(*iso);
  dcl-s recognisedOn date(*iso);
  dcl-s penaltyRate like(rate_t);

  clear loan;
  exec sql
    select rate, penalty_rate, start_date
      into :found.rate, :penaltyRate, :found.recognisedUpTo
      from LOAN
     where account_no = :accountNo
       and status = 'ACTIVE';
  if not nxSqlOk(sqlstate: sqlcode: 'read loan': res);
    return *off;
  endif;
  if sqlcode = 100;
    nxFail(res: NXE_LOAN_NOT_ACTIVE: field);
    return *off;
  endif;

  exec sql declare instalmentCursor cursor for
    select instalment_no, status, due_date, principal, interest,
           coalesce(recognised_on, due_date)
      from LOAN_INSTALMENT
     where account_no = :accountNo
       and status <> 'CANCELLED'
     order by instalment_no
     for read only;
  exec sql open instalmentCursor;
  if not nxSqlOk(sqlstate: sqlcode: 'open instalments': res);
    return *off;
  endif;
  row.accountNo = accountNo;
  dow *on;
    exec sql
      fetch next from instalmentCursor
       into :row.number, :status, :dueDate, :row.principal, :row.interest, :recognisedOn;
    if not nxRowRead(sqlcode);
      leave;
    endif;
    if status = 'SCHEDULED';
      found.scheduledPrincipal += row.principal;
      iter;
    endif;
    found.recognisedUpTo = dueDate;
    if status = 'DUE';
      row.penalty = nxPenalty(row.principal: row.interest: penaltyRate
                              : nxDaysBetween(recognisedOn: ctx.businessDate)
                              : nxPostingScale(NX_IDR));
      row.total = row.principal + row.interest + row.penalty;
      found.dueCount += 1;
      found.due(found.dueCount) = row;
    endif;
  enddo;
  if not nxSqlOk(sqlstate: sqlcode: 'fetch instalments': res);
    return *off;
  endif;
  exec sql close instalmentCursor;
  loan = found;
  return *on;
end-proc;

dcl-proc nxCollectInstalment export;
  dcl-pi *n ind;
    ctx          likeds(ctx_t) const;
    account      likeds(account_t) const;
    source       likeds(account_t) const;
    due          likeds(instalment_t) const;
    originBranch varchar(3) const;
    res          likeds(result_t);
  end-pi;

  dcl-ds draft likeds(draft_t);
  dcl-s journalNo int(20);

  nxDraftOpen(draft: 'LNR': originBranch: '');
  nxDraftAccount(draft: source: NX_DEBIT: due.total);
  nxDraftGl(draft: account.branchCode: NX_GL_LOAN_INTEREST: NX_IDR: NX_CREDIT: due.interest);
  nxDraftAccount(draft: account: NX_CREDIT: due.principal);
  nxDraftGl(draft: account.branchCode: NX_GL_PENALTY: NX_IDR: NX_CREDIT: due.penalty);
  journalNo = nxPost(ctx: draft: res);
  return journalNo > 0
         and markPaid(ctx: due: journalNo: res)
         and closeIfSettled(ctx: account.accountNo: res);
end-proc;

dcl-proc markPaid;
  dcl-pi *n ind;
    ctx        likeds(ctx_t) const;
    instalment likeds(instalment_t) const;
    journalNo  int(20) const;
    res        likeds(result_t);
  end-pi;

  exec sql
    update LOAN_INSTALMENT
       set status = 'PAID',
           penalty = :instalment.penalty,
           paid_on = :ctx.businessDate,
           paid_journal_no = :journalNo
     where account_no = :instalment.accountNo
       and instalment_no = :instalment.number;
  return nxSqlOk(sqlstate: sqlcode: 'pay instalment': res);
end-proc;

// A loan ends with its last open instalment, and its account closes with it.
dcl-proc closeIfSettled;
  dcl-pi *n ind;
    ctx       likeds(ctx_t) const;
    accountNo varchar(12) const;
    res       likeds(result_t);
  end-pi;

  exec sql
    update LOAN l
       set status = 'PAID_OFF'
     where l.account_no = :accountNo
       and not exists (select 1
                         from LOAN_INSTALMENT i
                        where i.account_no = l.account_no
                          and i.status in ('SCHEDULED', 'DUE'));
  if not nxSqlOk(sqlstate: sqlcode: 'close loan': res);
    return *off;
  endif;
  if sqlcode = 100;
    return *on;
  endif;
  return nxCloseAccount(ctx: accountNo: res);
end-proc;
