**free
ctl-opt nomain
        datfmt(*iso)
        decedit('0.')
        reqprexp(*require)
        option(*srcstmt: *nodebugio)
        text('Nexus400 rail payments and suspense');

/include 'qrpgleref/nxopsint.rpgleinc'
/include 'qrpgleref/nxrules.rpgleinc'

dcl-c ORDER_SENT     'SENT';
dcl-c ORDER_IN_DOUBT 'IN_DOUBT';
dcl-c ORDER_SETTLED  'SETTLED';
dcl-c ORDER_REJECTED 'REJECTED';

dcl-c RAIL_TIMEOUT   'RAIL_TIMEOUT';
dcl-c RAIL_MISMATCH  'RAIL_MISMATCH';
dcl-c NO_ANSWER      'No answer from the rail.';

dcl-c CREDIT_ACCOUNT 'CREDIT_ACCOUNT';

// journalNo is the outgoing transfer, settlementNo the journal that closed the order or zero.
dcl-ds order_t qualified template inz;
  orderId      varchar(20);
  rail         varchar(6);
  accountNo    varchar(12);
  amount       packed(19: 2);
  status       varchar(8);
  journalNo    int(20);
  settlementNo int(20);
end-ds;

// How an order is closed: SETTLED or REJECTED, and the origin branch of the journals.
dcl-ds closing_t qualified template inz;
  outcome      varchar(8);
  originBranch varchar(3);
end-ds;

// journalNo is the credit that waits in suspense.
dcl-ds item_t qualified template inz;
  suspenseId varchar(20);
  rail       varchar(6);
  amount     packed(19: 2);
  status     varchar(8);
  journalNo  int(20);
end-ds;

exec sql set option commit = *cs, naming = *sql, datfmt = *iso, closqlcsr = *endactgrp;

// ---------------------------------------------------------------- Outgoing transfer

dcl-proc nxRailOut export;
  dcl-pi *n;
    ctx     likeds(ctx_t);
    payload likeds(payload_t) const;
    res     likeds(result_t);
  end-pi;

  dcl-ds charge likeds(charge_t) inz(*likeds);
  dcl-s journalNo int(20);

  if not nxReadRail(nxRef(payload: 'rail'): charge.rail: res);
    return;
  endif;
  charge.txnCode = 'EXO';
  charge.title = 'External transfer by ' + charge.rail.code;
  charge.payerField = 'fromAccountNo';
  charge.creditGl = NX_GL_CLEARING;
  charge.fee = charge.rail.fee;
  charge.narrative = nxText(payload: 'beneficiaryName');
  journalNo = nxChargeAccount(ctx: payload: charge: res);
  if journalNo <> 0;
    createOrder(ctx: payload: charge.rail: journalNo: res);
  endif;
end-proc;

// The rail is asked after the commit, so the order starts as sent.
dcl-proc createOrder;
  dcl-pi *n;
    ctx       likeds(ctx_t) const;
    payload   likeds(payload_t) const;
    carrier   likeds(rail_t) const;
    journalNo int(20) const;
    res       likeds(result_t);
  end-pi;

  dcl-s orderId like(id_t);
  dcl-s accountNo like(ref_t);
  dcl-s toBank like(text_t);
  dcl-s toAccountNo like(text_t);
  dcl-s beneficiaryName like(text_t);
  dcl-s amount like(money_t);
  dcl-s createdAt timestamp;

  orderId = nxNextId('PO': res);
  if orderId = '';
    return;
  endif;
  accountNo = nxRef(payload: 'fromAccountNo');
  toBank = nxText(payload: 'toBank');
  toAccountNo = nxText(payload: 'toAccountNo');
  beneficiaryName = nxText(payload: 'beneficiaryName');
  amount = nxAmount(payload: 'amount');
  createdAt = nxNow();
  exec sql
    insert into PAYMENT_ORDER
           (order_id, rail, account_no, to_bank, to_account_no, beneficiary_name, amount, fee,
            journal_no, business_date, created_at)
    values (:orderId, :carrier.code, :accountNo, :toBank, :toAccountNo, :beneficiaryName, :amount,
            :carrier.fee, :journalNo, :ctx.businessDate, :createdAt);
  if nxSqlOk(sqlstate: sqlcode: 'insert payment order': res);
    reportOrder(res: orderId: ORDER_SENT);
    res.followUp = *on;
  endif;
end-proc;

// ---------------------------------------------------------------- Answer of the rail

// The synthetic rail adapter. It decides by the end of the destination account: 999 is rejected,
// 888 never answers and leaves the outcome empty, any other transfer is accepted.
dcl-proc nxAskRail export;
  dcl-pi *n ind;
    transferRef like(id_t) const;
    answer      likeds(railAnswer_t);
    res         likeds(result_t);
  end-pi;

  dcl-ds said likeds(railAnswer_t) inz(*likeds);

  exec sql
    select o.order_id,
           case when o.to_account_no like '%999' then 'REJECTED'
                when o.to_account_no like '%888' then ''
                else 'SETTLED' end
      into :said.orderId, :said.outcome
      from PAYMENT_ORDER o
      join JOURNAL j on j.journal_no = o.journal_no
     where j.reference = :transferRef;
  if not nxSqlOk(sqlstate: sqlcode: 'read sent order': res);
    return *off;
  endif;
  if sqlcode = 100;
    nxFail(res: NXE_INTERNAL_ERROR: '': 'The transfer has no payment order.');
    return *off;
  endif;
  answer = said;
  return *on;
end-proc;

dcl-proc nxRailAnswer export;
  dcl-pi *n;
    ctx    likeds(ctx_t) const;
    answer likeds(railAnswer_t) const;
    res    likeds(result_t);
  end-pi;

  dcl-ds author likeds(ctx_t);
  dcl-ds order likeds(order_t);
  dcl-s transferRef like(id_t);
  dcl-s dayOpen ind;

  transferRef = res.reference;
  author = ctx;
  if not nxSetOperation(author: 'EXTERNAL_TRANSFER': res)
     or not holdDay(author: dayOpen: res)
     or not lockOrder(answer.orderId: order: res)
     or not actAsAuthor(order.journalNo: author: res)
     or not nxKeepAnswer(answer: res);
    return;
  endif;

  reportOrder(res: order.orderId: ORDER_SENT);
  if dayOpen and order.status = ORDER_SENT;
    applyAnswer(author: order: answer.outcome: res);
  else;
    compareAnswer(author: order: answer.outcome: res);
  endif;
  // The command keeps the reference of the transfer, not the one of the journal that closed it.
  res.reference = transferRef;
end-proc;

// Holds the business day like any financial command. A day that is not open is no error here: the
// answer is kept and nothing is posted.
dcl-proc holdDay;
  dcl-pi *n ind;
    author  likeds(ctx_t);
    dayOpen ind;
    res     likeds(result_t);
  end-pi;

  dayOpen = nxCheckDay(author: res);
  if not dayOpen and res.errorSymbol = NXE_BUSINESS_DAY_CLOSED;
    res.errorSymbol = '';
    return *on;
  endif;
  return dayOpen;
end-proc;

// A journal caused by the rail carries maker, checker, channel and request of the transfer. For an
// approved transfer the context of the gate is the one of the second person.
dcl-proc actAsAuthor;
  dcl-pi *n ind;
    journalNo int(20) const;
    author    likeds(ctx_t);
    res       likeds(result_t);
  end-pi;

  exec sql
    select maker, coalesce(checker, ''), channel, coalesce(request_key, ''),
           coalesce(approval_id, ''), coalesce(correlation_id, ''), origin_branch
      into :author.userId, :author.checker, :author.channel, :author.requestKey,
           :author.approvalId, :author.correlationId, :author.originBranch
      from JOURNAL
     where journal_no = :journalNo;
  if not nxSqlOk(sqlstate: sqlcode: 'read transfer journal': res);
    return *off;
  endif;
  if sqlcode = 100;
    nxFail(res: NXE_INTERNAL_ERROR: '': 'The payment order has no journal.');
    return *off;
  endif;
  return *on;
end-proc;

dcl-proc nxKeepAnswer export;
  dcl-pi *n ind;
    answer likeds(railAnswer_t) const;
    res    likeds(result_t);
  end-pi;

  dcl-s message like(text_t);

  select;
    when answer.outcome = ORDER_SETTLED;
      message = 'Accepted by the receiving bank.';
    when answer.outcome = ORDER_REJECTED;
      message = 'Rejected by the receiving bank.';
    other;
      message = NO_ANSWER;
  endsl;
  exec sql
    update PAYMENT_ORDER
       set adapter_message = :message
     where order_id = :answer.orderId;
  return nxSqlOk(sqlstate: sqlcode: 'keep rail answer': res);
end-proc;

dcl-proc applyAnswer;
  dcl-pi *n;
    author likeds(ctx_t) const;
    order  likeds(order_t) const;
    answer varchar(8) const;
    res    likeds(result_t);
  end-pi;

  dcl-ds closing likeds(closing_t) inz(*likeds);

  if answer = '';
    leaveInDoubt(author: order: res);
    return;
  endif;
  if answer = ORDER_REJECTED
     and not nxLockJournalAccounts(order.journalNo: 'orderId': *off: res);
    return;
  endif;
  closing.outcome = answer;
  closing.originBranch = author.originBranch;
  if closeOrder(author: order: closing: res);
    reportOrder(res: order.orderId: answer);
  endif;
end-proc;

dcl-proc leaveInDoubt;
  dcl-pi *n;
    author likeds(ctx_t) const;
    order  likeds(order_t) const;
    res    likeds(result_t);
  end-pi;

  dcl-s exceptionId like(id_t);

  exceptionId = markInDoubt(author: order: res);
  if exceptionId <> '';
    reportOrder(res: order.orderId: ORDER_IN_DOUBT);
    nxAddDetail(res: 'exceptionId': exceptionId);
  endif;
end-proc;

dcl-proc nxDoubtOrder export;
  dcl-pi *n ind;
    ctx     likeds(ctx_t) const;
    orderId like(id_t) const;
    doubted ind;
    res     likeds(result_t);
  end-pi;

  dcl-ds order likeds(order_t);

  doubted = *off;
  if not lockOrder(orderId: order: res);
    return *off;
  endif;
  if order.status <> ORDER_SENT;
    return *on;
  endif;
  doubted = (markInDoubt(ctx: order: res) <> '');
  return doubted;
end-proc;

// Lock the order first. Returns the exception that asks the staff to resolve it.
dcl-proc markInDoubt;
  dcl-pi *n like(id_t);
    author likeds(ctx_t) const;
    order  likeds(order_t) const;
    res    likeds(result_t);
  end-pi;

  exec sql
    update PAYMENT_ORDER
       set status = 'IN_DOUBT'
     where order_id = :order.orderId;
  if not nxSqlOk(sqlstate: sqlcode: 'mark order in doubt': res);
    return '';
  endif;
  return openOrderException(author: order: RAIL_TIMEOUT: NO_ANSWER: res);
end-proc;

// The order was resolved, or taken into doubt by the end of day, before the answer came. The first
// result of the command stays as it is.
dcl-proc compareAnswer;
  dcl-pi *n;
    author likeds(ctx_t) const;
    order  likeds(order_t) const;
    answer varchar(8) const;
    res    likeds(result_t);
  end-pi;

  dcl-s exceptionId like(id_t);

  if answer <> '' and answer <> order.status
     and (order.status = ORDER_SETTLED or order.status = ORDER_REJECTED);
    exceptionId = openOrderException(author: order: RAIL_MISMATCH: 'Order is ' + order.status
                                     + ', the rail answered ' + answer + '.': res);
  endif;
end-proc;

dcl-proc openOrderException;
  dcl-pi *n like(id_t);
    author        likeds(ctx_t) const;
    order         likeds(order_t) const;
    exceptionType varchar(24) const;
    detail        varchar(200) const;
    res           likeds(result_t);
  end-pi;

  dcl-ds item likeds(exception_t) inz(*likeds);

  item.exceptionType = exceptionType;
  item.businessDate = author.businessDate;
  item.branchCode = NX_CENTRAL;
  item.amount = order.amount;
  item.currency = NX_IDR;
  item.sourceRef = order.orderId;
  item.detail = detail;
  item.uniqueMarker = orderMarker(exceptionType: order.orderId);
  return nxOpenException(item: res);
end-proc;

// An order has at most one exception of each type.
dcl-proc orderMarker;
  dcl-pi *n varchar(60);
    exceptionType varchar(24) const;
    orderId       like(id_t) const;
  end-pi;

  return exceptionType + ':' + orderId;
end-proc;

// ---------------------------------------------------------------- Orders

dcl-proc nxRailResolve export;
  dcl-pi *n;
    ctx     likeds(ctx_t);
    payload likeds(payload_t) const;
    res     likeds(result_t);
  end-pi;

  dcl-ds order likeds(order_t);
  dcl-ds closing likeds(closing_t) inz(*likeds);
  dcl-s correcting ind;

  closing.outcome = nxRef(payload: 'outcome');
  if not lockOrder(nxRef(payload: 'orderId'): order: res)
     or not checkResolvable(ctx: order: closing.outcome: res);
    return;
  endif;
  if closing.outcome = ORDER_REJECTED
     and not nxLockJournalAccounts(order.journalNo: 'orderId': *off: res);
    return;
  endif;

  if not nxAuthoriseService(ctx: payload:
                            'Order ' + order.orderId + ' resolved as ' + closing.outcome + ', '
                            + nxMoneyText(order.amount) + ' ' + NX_IDR + ' by ' + order.rail:
                            res);
    return;
  endif;

  correcting = (order.status = ORDER_SETTLED);
  closing.originBranch = nxOriginBranch(ctx: '');
  if closeOrder(ctx: order: closing: res)
     and resolveException(ctx: order.orderId: correcting: res);
    reportOrder(res: order.orderId: closing.outcome);
  endif;
end-proc;

dcl-proc checkResolvable;
  dcl-pi *n ind;
    ctx     likeds(ctx_t) const;
    order   likeds(order_t) const;
    outcome varchar(8) const;
    res     likeds(result_t);
  end-pi;

  dcl-s maker varchar(10);
  dcl-s mismatches int(10);

  if order.orderId = '';
    nxFail(res: NXE_ORDER_NOT_FOUND: 'orderId');
    return *off;
  endif;
  exec sql
    select j.maker,
           (select count(*)
              from EXCEPTION_ITEM e
             where e.exception_type = 'RAIL_MISMATCH'
               and e.source_ref = :order.orderId
               and e.status = 'OPEN')
      into :maker, :mismatches
      from JOURNAL j
     where j.journal_no = :order.journalNo;
  if not nxSqlOk(sqlstate: sqlcode: 'read maker of order': res);
    return *off;
  endif;
  if sqlcode = 100;
    nxFail(res: NXE_INTERNAL_ERROR: '': 'The payment order has no journal.');
    return *off;
  endif;

  select;
    when maker = ctx.userId;
      nxFail(res: NXE_SELF_APPROVAL_FORBIDDEN: 'orderId');
    when order.status = ORDER_SENT or order.status = ORDER_IN_DOUBT;
      return *on;
    // The bank booked a settlement and the rail said no. Only this contradiction can be corrected.
    when order.status = ORDER_SETTLED and outcome = ORDER_REJECTED and mismatches > 0;
      return *on;
    other;
      nxFail(res: NXE_ORDER_NOT_IN_DOUBT: 'orderId');
  endsl;
  return *off;
end-proc;

// Resolves the exception that made the order a case for the staff. It may be closed already, except
// for a correction, which is allowed only by an open exception.
dcl-proc resolveException;
  dcl-pi *n ind;
    ctx        likeds(ctx_t) const;
    orderId    like(id_t) const;
    correcting ind const;
    res        likeds(result_t);
  end-pi;

  dcl-s exceptionType varchar(24) inz(RAIL_TIMEOUT);
  dcl-s marker varchar(60);
  dcl-s exceptionId like(id_t);
  dcl-s status varchar(8);

  if correcting;
    exceptionType = RAIL_MISMATCH;
  endif;
  marker = orderMarker(exceptionType: orderId);
  // EXCEPTION_RESOLVE can close the same exception by hand. The status is judged after the lock is
  // granted. A search for an open one could be decided before that.
  exec sql
    select exception_id, status
      into :exceptionId, :status
      from EXCEPTION_ITEM
     where unique_marker = :marker
      with rs use and keep exclusive locks;
  if not nxSqlOk(sqlstate: sqlcode: 'lock exception of order': res);
    return *off;
  endif;
  if sqlcode <> 100 and status = 'OPEN';
    return nxCloseException(ctx: exceptionId: '': res);
  endif;
  // A correction rests on the open contradiction. An order in doubt can do without its exception.
  if correcting;
    nxFail(res: NXE_ORDER_NOT_IN_DOUBT: 'orderId');
  endif;
  return not correcting;
end-proc;

// Leaves order.orderId empty when the order does not exist.
dcl-proc lockOrder;
  dcl-pi *n ind;
    orderId like(ref_t) const;
    order   likeds(order_t);
    res     likeds(result_t);
  end-pi;

  dcl-ds found likeds(order_t) inz(*likeds);

  clear order;
  exec sql
    select order_id, rail, account_no, amount, status, journal_no,
           coalesce(settlement_journal_no, 0)
      into :found.orderId, :found.rail, :found.accountNo, :found.amount, :found.status,
           :found.journalNo, :found.settlementNo
      from PAYMENT_ORDER
     where order_id = :orderId
      with rs use and keep exclusive locks;
  if not nxSqlOk(sqlstate: sqlcode: 'lock payment order': res);
    return *off;
  endif;
  if sqlcode <> 100;
    order = found;
  endif;
  return *on;
end-proc;

// Posts what the outcome needs and closes the order. For a rejection lock the accounts of the
// transfer first.
dcl-proc closeOrder;
  dcl-pi *n ind;
    ctx     likeds(ctx_t) const;
    order   likeds(order_t) const;
    closing likeds(closing_t) const;
    res     likeds(result_t);
  end-pi;

  dcl-s narrative like(text_t);
  dcl-s journalNo int(20);
  dcl-s resolvedAt timestamp;

  // A settlement posts nothing to the payer. The lock is for ACCOUNT_CLOSE, which reads the orders
  // of its account without waiting and relies on none of them ending meanwhile.
  if not nxLockAccounts(order.accountNo: '': res)
     or not readNarrative(order.journalNo: narrative: res);
    return *off;
  endif;

  if closing.outcome = ORDER_SETTLED;
    journalNo = postSettlement(ctx: order: closing.originBranch: narrative: res);
  else;
    // A settlement booked by mistake goes back before the transfer itself.
    if order.settlementNo <> 0
       and postReversal(ctx: order.settlementNo: closing.originBranch: narrative: res) = 0;
      return *off;
    endif;
    journalNo = postReversal(ctx: order.journalNo: closing.originBranch: narrative: res);
  endif;
  if journalNo = 0;
    return *off;
  endif;

  resolvedAt = nxNow();
  exec sql
    update PAYMENT_ORDER
       set status = :closing.outcome,
           settlement_journal_no = :journalNo,
           resolved_at = :resolvedAt
     where order_id = :order.orderId;
  return nxSqlOk(sqlstate: sqlcode: 'close payment order': res);
end-proc;

// The narrative of the first journal, which the journals that follow from it repeat.
dcl-proc readNarrative;
  dcl-pi *n ind;
    journalNo int(20) const;
    narrative like(text_t);
    res       likeds(result_t);
  end-pi;

  dcl-s found like(text_t);

  exec sql
    select coalesce(narrative, '')
      into :found
      from JOURNAL
     where journal_no = :journalNo;
  if not nxSqlOk(sqlstate: sqlcode: 'read narrative': res);
    return *off;
  endif;
  if sqlcode = 100;
    nxFail(res: NXE_INTERNAL_ERROR: '': 'The first journal does not exist.');
    return *off;
  endif;
  narrative = found;
  return *on;
end-proc;

dcl-proc postSettlement;
  dcl-pi *n int(20);
    ctx          likeds(ctx_t) const;
    order        likeds(order_t) const;
    originBranch varchar(3) const;
    narrative    like(text_t) const;
    res          likeds(result_t);
  end-pi;

  dcl-ds rail likeds(rail_t);
  dcl-ds draft likeds(draft_t);

  if not nxReadRail(order.rail: rail: res);
    return 0;
  endif;
  nxDraftOpen(draft: 'EXS': originBranch: narrative);
  nxDraftGl(draft: NX_CENTRAL: NX_GL_CLEARING: NX_IDR: NX_DEBIT: order.amount);
  nxDraftGl(draft: NX_CENTRAL: rail.settlementGl: NX_IDR: NX_CREDIT: order.amount);
  return nxPost(ctx: draft: res);
end-proc;

dcl-proc postReversal;
  dcl-pi *n int(20);
    ctx          likeds(ctx_t) const;
    journalNo    int(20) const;
    originBranch varchar(3) const;
    narrative    like(text_t) const;
    res          likeds(result_t);
  end-pi;

  dcl-ds draft likeds(draft_t);

  if not nxDraftReversal(journalNo: draft: res);
    return 0;
  endif;
  draft.originBranch = originBranch;
  draft.narrative = narrative;
  return nxPost(ctx: draft: res);
end-proc;

dcl-proc reportOrder;
  dcl-pi *n;
    res     likeds(result_t);
    orderId like(id_t) const;
    status  varchar(8) const;
  end-pi;

  res.detail = '';
  nxAddDetail(res: 'orderId': orderId);
  nxAddDetail(res: 'orderStatus': status);
end-proc;

// ---------------------------------------------------------------- Incoming credits and suspense

dcl-proc nxRailIn export;
  dcl-pi *n;
    ctx     likeds(ctx_t);
    payload likeds(payload_t) const;
    res     likeds(result_t);
  end-pi;

  dcl-ds rail likeds(rail_t);
  dcl-ds account likeds(account_t);
  dcl-ds terms likeds(terms_t) inz(*likeds);
  dcl-ds draft likeds(draft_t);
  dcl-s amount like(money_t);
  dcl-s reason like(symbol_t);
  dcl-s journalNo int(20);

  if not nxCheckScale(payload: 'amount': nxPostingScale(NX_IDR): res)
     or not nxReadRail(nxRef(payload: 'rail'): rail: res)
     or not findPayee(nxText(payload: 'toAccountNo'): account: reason: res);
    return;
  endif;

  amount = nxAmount(payload: 'amount');
  terms.hasAmount = *on;
  terms.amount = amount;
  terms.currency = NX_IDR;
  terms.originBranch = nxOriginBranch(ctx: '');
  terms.summary = 'Incoming credit by ' + rail.code + ', ' + nxMoneyText(amount) + ' ' + NX_IDR;
  if not nxAuthorise(ctx: payload: terms: res);
    return;
  endif;

  nxDraftOpen(draft: 'EXI': terms.originBranch: nxText(payload: 'senderName'));
  nxDraftGl(draft: NX_CENTRAL: rail.settlementGl: NX_IDR: NX_DEBIT: amount);
  if reason = '';
    nxDraftAccount(draft: account: NX_CREDIT: amount);
  else;
    draft.txnCode = 'SUS';
    nxDraftGl(draft: NX_CENTRAL: NX_GL_SUSPENSE: NX_IDR: NX_CREDIT: amount);
  endif;
  journalNo = nxPost(ctx: draft: res);
  if journalNo <> 0 and reason <> '';
    openSuspense(ctx: payload: reason: journalNo: res);
  endif;
end-proc;

// Locks the account to credit. reason stays empty when the credit is possible. Otherwise it is the
// error symbol under which the money waits in suspense: an incoming credit is never refused.
dcl-proc findPayee;
  dcl-pi *n ind;
    toAccountNo like(text_t) const;
    account     likeds(account_t);
    reason      like(symbol_t);
    res         likeds(result_t);
  end-pi;

  dcl-ds attempt likeds(result_t) inz(*likeds);
  dcl-s accountNo like(ref_t);
  dcl-s creditable ind;

  clear account;
  reason = '';
  // The sender may write any text. A longer one must not be cut into the number of an account.
  if %len(toAccountNo) > %len(account.accountNo: *max);
    reason = NXE_ACCOUNT_NOT_FOUND;
    return *on;
  endif;
  accountNo = toAccountNo;
  creditable = nxLoadAccount(accountNo: 'toAccountNo': account: attempt)
               and nxCheckCredit(account: 'toAccountNo': attempt);
  if attempt.retry or attempt.errorSymbol = NXE_INTERNAL_ERROR;
    res = attempt;
    return *off;
  endif;
  if not creditable;
    reason = attempt.errorSymbol;
  endif;
  // The currency is judged after the kind of account and before its state.
  if account.accountNo <> '' and account.currency <> NX_IDR
     and reason <> NXE_PRODUCT_NOT_ELIGIBLE;
    reason = NXE_CURRENCY_MISMATCH;
  endif;
  return *on;
end-proc;

dcl-proc openSuspense;
  dcl-pi *n;
    ctx       likeds(ctx_t) const;
    payload   likeds(payload_t) const;
    reason    like(symbol_t) const;
    journalNo int(20) const;
    res       likeds(result_t);
  end-pi;

  dcl-s suspenseId like(id_t);
  dcl-s rail like(ref_t);
  dcl-s toAccountNo like(text_t);
  dcl-s senderBank like(text_t);
  dcl-s senderName like(text_t);
  dcl-s amount like(money_t);
  dcl-s createdAt timestamp;

  suspenseId = nxNextId('SU': res);
  if suspenseId = '';
    return;
  endif;
  rail = nxRef(payload: 'rail');
  toAccountNo = nxText(payload: 'toAccountNo');
  senderBank = nxText(payload: 'senderBank');
  senderName = nxText(payload: 'senderName');
  amount = nxAmount(payload: 'amount');
  createdAt = nxNow();
  exec sql
    insert into SUSPENSE_ITEM
           (suspense_id, rail, to_account_no, amount, currency, reason, sender_bank, sender_name,
            journal_no, business_date, created_at)
    values (:suspenseId, :rail, :toAccountNo, :amount, 'IDR', :reason, :senderBank, :senderName,
            :journalNo, :ctx.businessDate, :createdAt);
  if nxSqlOk(sqlstate: sqlcode: 'insert suspense item': res);
    nxAddDetail(res: 'suspenseId': suspenseId);
  endif;
end-proc;

dcl-proc nxSuspResolve export;
  dcl-pi *n;
    ctx     likeds(ctx_t);
    payload likeds(payload_t) const;
    res     likeds(result_t);
  end-pi;

  dcl-ds item likeds(item_t);
  dcl-ds rail likeds(rail_t);
  dcl-ds account likeds(account_t);
  dcl-ds terms likeds(terms_t) inz(*likeds);
  dcl-ds draft likeds(draft_t);
  dcl-s narrative like(text_t);
  dcl-s crediting ind;
  dcl-s closed ind;
  dcl-s journalNo int(20);

  if not lockItem(nxRef(payload: 'suspenseId'): item: res);
    return;
  endif;
  crediting = (nxRef(payload: 'action') = CREDIT_ACCOUNT);
  if crediting;
    if not loadBeneficiary(nxRef(payload: 'accountNo'): account: res);
      return;
    endif;
    terms.summary = ' credited to ' + account.accountNo;
  else;
    if not nxReadRail(item.rail: rail: res);
      return;
    endif;
    terms.summary = ' returned by ' + rail.code;
  endif;

  // Only a credit to a customer counts against the authority of the second person.
  terms.hasAmount = crediting;
  terms.amount = item.amount;
  terms.currency = NX_IDR;
  terms.originBranch = nxOriginBranch(ctx: '');
  terms.summary = 'Suspense item ' + item.suspenseId + terms.summary + ', '
                + nxMoneyText(item.amount) + ' ' + NX_IDR;
  if not nxAuthorise(ctx: payload: terms: res)
     or not readNarrative(item.journalNo: narrative: res);
    return;
  endif;

  nxDraftOpen(draft: 'SUR': terms.originBranch: narrative);
  nxDraftGl(draft: NX_CENTRAL: NX_GL_SUSPENSE: NX_IDR: NX_DEBIT: item.amount);
  if crediting;
    nxDraftAccount(draft: account: NX_CREDIT: item.amount);
  else;
    nxDraftGl(draft: NX_CENTRAL: rail.settlementGl: NX_IDR: NX_CREDIT: item.amount);
  endif;
  journalNo = nxPost(ctx: draft: res);
  if journalNo <> 0;
    closed = closeItem(item.suspenseId: journalNo: res);
  endif;
end-proc;

dcl-proc lockItem;
  dcl-pi *n ind;
    suspenseId like(ref_t) const;
    item       likeds(item_t);
    res        likeds(result_t);
  end-pi;

  dcl-ds found likeds(item_t) inz(*likeds);

  exec sql
    select suspense_id, rail, amount, status, journal_no
      into :found.suspenseId, :found.rail, :found.amount, :found.status, :found.journalNo
      from SUSPENSE_ITEM
     where suspense_id = :suspenseId
      with rs use and keep exclusive locks;
  if not nxSqlOk(sqlstate: sqlcode: 'lock suspense item': res);
    return *off;
  endif;
  if sqlcode = 100 or found.status <> 'OPEN';
    nxFail(res: NXE_SUSPENSE_NOT_OPEN: 'suspenseId');
    return *off;
  endif;
  item = found;
  return *on;
end-proc;

dcl-proc loadBeneficiary;
  dcl-pi *n ind;
    accountNo like(ref_t) const;
    account   likeds(account_t);
    res       likeds(result_t);
  end-pi;

  if accountNo = '';
    nxFail(res: NXE_VALIDATION_FAILED: 'accountNo': 'A credit needs an account.');
    return *off;
  endif;
  if not nxLoadAccount(accountNo: 'accountNo': account: res)
     or not nxCheckCredit(account: 'accountNo': res);
    return *off;
  endif;
  if account.currency <> NX_IDR;
    nxFail(res: NXE_CURRENCY_MISMATCH: 'accountNo');
    return *off;
  endif;
  return *on;
end-proc;

dcl-proc closeItem;
  dcl-pi *n ind;
    suspenseId like(id_t) const;
    journalNo  int(20) const;
    res        likeds(result_t);
  end-pi;

  dcl-s resolvedAt timestamp;

  resolvedAt = nxNow();
  exec sql
    update SUSPENSE_ITEM
       set status = 'RESOLVED',
           resolution_journal_no = :journalNo,
           resolved_at = :resolvedAt
     where suspense_id = :suspenseId;
  return nxSqlOk(sqlstate: sqlcode: 'close suspense item': res);
end-proc;
