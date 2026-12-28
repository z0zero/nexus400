**free
ctl-opt nomain
        datfmt(*iso)
        decedit('0.')
        reqprexp(*require)
        option(*srcstmt: *nodebugio)
        text('Nexus400 reversal');

/include 'qrpgleref/nxopsint.rpgleinc'

dcl-ds original_t qualified template inz;
  journalNo    int(20);
  txnCode      varchar(3);
  businessDate date(*iso);
  originBranch varchar(3);
  tillId       varchar(20);
  reversible   ind;
  reversed     ind;
end-ds;

exec sql set option commit = *cs, naming = *sql, datfmt = *iso, closqlcsr = *endactgrp;

dcl-proc nxReverse export;
  dcl-pi *n;
    ctx     likeds(ctx_t);
    payload likeds(payload_t) const;
    res     likeds(result_t);
  end-pi;

  dcl-ds original likeds(original_t);
  dcl-ds till likeds(till_t);
  dcl-ds draft likeds(draft_t);
  dcl-ds terms likeds(terms_t) inz(*likeds);
  dcl-s usesTill ind;
  dcl-s cashAmount like(money_t);
  dcl-s journalNo int(20);

  if not readOriginal(nxRef(payload: 'reference'): original: res)
     or not checkOriginal(ctx: original: res);
    return;
  endif;
  // Till and vault come before the accounts in the lock order. A manual journal has no account
  // lines, so its vault check can come first without changing which error is reported.
  usesTill = (original.txnCode = 'DEP' or original.txnCode = 'WDL');
  if (usesTill and not checkTill(original: till: res))
     or not nxDraftReversal(original.journalNo: draft: res)
     or (original.txnCode = 'GLJ' and not nxCheckVault(draft: 'reference': res))
     or not nxLockJournalAccounts(original.journalNo: 'reference': *on: res);
    return;
  endif;
  if usesTill;
    cashAmount = tillMovement(draft);
    if till.expected + cashAmount < 0;
      nxFail(res: NXE_TILL_INSUFFICIENT_CASH: 'reference');
      return;
    endif;
  endif;

  // A manual journal goes to a second person of FINANCE whatever its amount.
  terms.hasAmount = (original.txnCode <> 'GLJ');
  terms.currency = firstCurrency(draft);
  terms.amount = originalTotal(draft: terms.currency);
  terms.originBranch = nxOriginBranch(ctx: '');
  terms.tillId = original.tillId;
  terms.summary = 'Reversal of ' + nxRef(payload: 'reference') + ', '
                + nxMoneyText(terms.amount) + ' ' + terms.currency;
  if not nxAuthorise(ctx: payload: terms: res);
    return;
  endif;

  draft.originBranch = terms.originBranch;
  draft.narrative = nxText(payload: 'reason');
  draft.tillId = original.tillId;
  if usesTill and not nxMoveTill(original.tillId: cashAmount: res);
    return;
  endif;
  journalNo = nxPost(ctx: draft: res);
end-proc;

dcl-proc readOriginal;
  dcl-pi *n ind;
    reference like(ref_t) const;
    original  likeds(original_t);
    res       likeds(result_t);
  end-pi;

  dcl-ds found likeds(original_t) inz(*likeds);
  dcl-s reversible char(1);
  dcl-s reversals int(10);

  exec sql
    select j.journal_no, j.txn_code, j.business_date, j.origin_branch, coalesce(j.till_id, ''),
           t.reversible,
           (select count(*) from JOURNAL r where r.reversal_of = j.journal_no)
      into :found.journalNo, :found.txnCode, :found.businessDate, :found.originBranch,
           :found.tillId, :reversible, :reversals
      from JOURNAL j
      join TXN_CODE t on t.code = j.txn_code
     where j.reference = :reference;
  if not nxSqlOk(sqlstate: sqlcode: 'read journal': res);
    return *off;
  endif;
  if sqlcode = 100;
    nxFail(res: NXE_JOURNAL_NOT_FOUND: 'reference');
    return *off;
  endif;
  found.reversible = (reversible = 'Y');
  found.reversed = (reversals > 0);
  original = found;
  return *on;
end-proc;

dcl-proc checkOriginal;
  dcl-pi *n ind;
    ctx      likeds(ctx_t) const;
    original likeds(original_t) const;
    res      likeds(result_t);
  end-pi;

  select;
    when not original.reversible;
      nxFail(res: NXE_NOT_REVERSIBLE: 'reference');
    when original.reversed;
      nxFail(res: NXE_ALREADY_REVERSED: 'reference');
    when (original.txnCode = 'GLJ') <> (ctx.roleCode = 'FINANCE');
      nxFail(res: NXE_FORBIDDEN: 'reference');
    when not ctx.bankScope and ctx.branchCode <> original.originBranch;
      nxFail(res: NXE_BRANCH_SCOPE: 'reference');
    when isSameDayOnly(original.txnCode) and original.businessDate <> ctx.businessDate;
      nxFail(res: NXE_NOT_REVERSIBLE: 'reference');
    other;
      return *on;
  endsl;
  return *off;
end-proc;

// Cash and payments that leave the bank the same day.
dcl-proc isSameDayOnly;
  dcl-pi *n ind;
    txnCode varchar(3) const;
  end-pi;

  return (txnCode = 'DEP' or txnCode = 'WDL' or txnCode = 'BIL' or txnCode = 'QRP');
end-proc;

// Cash can go back only through the till session that moved it. Opening data has cash journals
// without a session.
dcl-proc checkTill;
  dcl-pi *n ind;
    original likeds(original_t) const;
    till     likeds(till_t);
    res      likeds(result_t);
  end-pi;

  clear till;
  if original.tillId <> '' and not nxLockTill(original.tillId: till: res);
    return *off;
  endif;
  if till.status <> 'OPEN';
    nxFail(res: NXE_NOT_REVERSIBLE: 'reference');
    return *off;
  endif;
  return *on;
end-proc;

dcl-proc nxDraftReversal export;
  dcl-pi *n ind;
    journalNo int(20) const;
    draft     likeds(draft_t);
    res       likeds(result_t);
  end-pi;

  dcl-ds line likeds(journalLine_t) inz(*likeds);

  nxDraftOpen(draft: 'REV': NX_CENTRAL: '');
  draft.reversalOf = journalNo;

  exec sql declare lineCursor cursor for
    select branch_code, gl_code, coalesce(account_no, ''), currency,
           case dr_cr when 'D' then 'C' else 'D' end, amount
      from JOURNAL_LINE
     where journal_no = :journalNo
     order by line_no;
  exec sql open lineCursor;
  if not nxSqlOk(sqlstate: sqlcode: 'open journal lines': res);
    return *off;
  endif;
  dow draft.lineCount < NX_MAX_LINES;
    exec sql
      fetch next from lineCursor
       into :line.branchCode, :line.glCode, :line.accountNo, :line.currency, :line.side,
            :line.amount;
    if not nxRowRead(sqlcode);
      leave;
    endif;
    draft.lineCount += 1;
    draft.lines(draft.lineCount) = line;
  enddo;
  if not nxSqlOk(sqlstate: sqlcode: 'fetch journal lines': res);
    return *off;
  endif;
  exec sql close lineCursor;
  return *on;
end-proc;

dcl-proc nxLockJournalAccounts export;
  dcl-pi *n ind;
    journalNo int(20) const;
    field     varchar(40) const;
    needFunds ind const;
    res       likeds(result_t);
  end-pi;

  dcl-ds account likeds(account_t);
  dcl-s accountNo varchar(12);
  dcl-s toDebit like(money_t);
  dcl-s closed ind;
  dcl-s short ind;

  // The reversal debits what the journal credited.
  exec sql declare accountCursor cursor for
    select account_no, sum(case dr_cr when 'C' then amount else - amount end)
      from JOURNAL_LINE
     where journal_no = :journalNo
       and account_no is not null
     group by account_no
     order by account_no;
  exec sql open accountCursor;
  if not nxSqlOk(sqlstate: sqlcode: 'open journal accounts': res);
    return *off;
  endif;
  dow *on;
    exec sql fetch next from accountCursor into :accountNo, :toDebit;
    if not nxRowRead(sqlcode);
      leave;
    endif;
    if not nxLoadAccount(accountNo: field: account: res);
      return *off;
    endif;
    closed = closed or account.status = 'CLOSED';
    short = short or (toDebit > 0 and account.available < toDebit);
  enddo;
  if not nxSqlOk(sqlstate: sqlcode: 'fetch journal accounts': res);
    return *off;
  endif;
  exec sql close accountCursor;

  if closed;
    nxFail(res: NXE_ACCOUNT_CLOSED: field);
    return *off;
  endif;
  if short and needFunds;
    nxFail(res: NXE_INSUFFICIENT_FUNDS: field);
    return *off;
  endif;
  return *on;
end-proc;

// Net debit of teller cash: positive when the reversal puts cash back into the till.
dcl-proc tillMovement;
  dcl-pi *n like(money_t);
    draft likeds(draft_t) const;
  end-pi;

  dcl-s index int(10);
  dcl-s net like(money_t);

  for index = 1 to draft.lineCount;
    if draft.lines(index).glCode = NX_GL_TELLER_CASH;
      if draft.lines(index).side = NX_DEBIT;
        net += draft.lines(index).amount;
      else;
        net -= draft.lines(index).amount;
      endif;
    endif;
  endfor;
  return net;
end-proc;

// Currency of the first debit line of the original, which is a credit line here.
dcl-proc firstCurrency;
  dcl-pi *n varchar(3);
    draft likeds(draft_t) const;
  end-pi;

  dcl-s index int(10);

  for index = 1 to draft.lineCount;
    if draft.lines(index).side = NX_CREDIT;
      return draft.lines(index).currency;
    endif;
  endfor;
  return NX_IDR;
end-proc;

// What the original debited outside the inter-branch account.
dcl-proc originalTotal;
  dcl-pi *n like(money_t);
    draft    likeds(draft_t) const;
    currency varchar(3) const;
  end-pi;

  dcl-s index int(10);
  dcl-s total like(money_t);

  for index = 1 to draft.lineCount;
    if draft.lines(index).side = NX_CREDIT and draft.lines(index).currency = currency
       and draft.lines(index).glCode <> NX_GL_INTERBRANCH;
      total += draft.lines(index).amount;
    endif;
  endfor;
  return total;
end-proc;
