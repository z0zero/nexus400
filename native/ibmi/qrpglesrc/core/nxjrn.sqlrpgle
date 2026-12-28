**free
ctl-opt nomain
        datfmt(*iso)
        decedit('0.')
        reqprexp(*require)
        option(*srcstmt: *nodebugio)
        text('Nexus400 posting');

/include 'qrpgleref/nxcore.rpgleinc'

// Branches times currencies of one journal. The catalogue has 5 branches and 4 currencies.
dcl-c MAX_POSITIONS 60;

dcl-ds position_t qualified template inz;
  branchCode varchar(3);
  currency   varchar(3);
  net        packed(19: 2);
end-ds;

dcl-ds positions_t qualified template inz;
  count int(10);
  item  likeds(position_t) dim(MAX_POSITIONS);
end-ds;

dcl-pr runCommand extpgm('QCMDEXC');
  command       char(200) const options(*varsize);
  commandLength packed(15: 5) const;
end-pr;

exec sql set option commit = *cs, naming = *sql, datfmt = *iso, closqlcsr = *endactgrp;

dcl-proc nxOriginBranch export;
  dcl-pi *n varchar(3);
    ctx         likeds(ctx_t) const;
    debitBranch varchar(3) const;
  end-pi;

  if ctx.approving;
    return ctx.originBranch;
  endif;
  if not ctx.bankScope and not ctx.serviceUser;
    return ctx.branchCode;
  endif;
  if debitBranch = '';
    return NX_CENTRAL;
  endif;
  return debitBranch;
end-proc;

dcl-proc nxDraftOpen export;
  dcl-pi *n;
    draft        likeds(draft_t);
    txnCode      varchar(3) const;
    originBranch varchar(3) const;
    narrative    like(text_t) const;
  end-pi;

  clear draft;
  draft.txnCode = txnCode;
  draft.originBranch = originBranch;
  draft.narrative = narrative;
end-proc;

dcl-proc nxDraftAccount export;
  dcl-pi *n;
    draft   likeds(draft_t);
    account likeds(account_t) const;
    side    char(1) const;
    amount  like(money_t) const;
  end-pi;

  dcl-ds line likeds(journalLine_t) inz(*likeds);

  line.branchCode = account.branchCode;
  line.glCode = account.controlGl;
  line.accountNo = account.accountNo;
  line.currency = account.currency;
  line.side = side;
  line.amount = amount;
  addLine(draft: line);
end-proc;

dcl-proc nxDraftGl export;
  dcl-pi *n;
    draft      likeds(draft_t);
    branchCode varchar(3) const;
    glCode     varchar(4) const;
    currency   varchar(3) const;
    side       char(1) const;
    amount     like(money_t) const;
  end-pi;

  dcl-ds line likeds(journalLine_t) inz(*likeds);

  line.branchCode = branchCode;
  line.glCode = glCode;
  line.currency = currency;
  line.side = side;
  line.amount = amount;
  addLine(draft: line);
end-proc;

dcl-proc addLine;
  dcl-pi *n;
    draft likeds(draft_t);
    line  likeds(journalLine_t) const;
  end-pi;

  if line.amount = 0;
    return;
  endif;
  if draft.lineCount = NX_MAX_LINES;
    draft.overflow = *on;
    return;
  endif;
  draft.lineCount += 1;
  draft.lines(draft.lineCount) = line;
end-proc;

dcl-proc nxPost export;
  dcl-pi *n int(20);
    ctx   likeds(ctx_t) const;
    draft likeds(draft_t);
    res   likeds(result_t);
  end-pi;

  dcl-s journalNo int(20);

  if draft.lineCount = 0 and not draft.overflow;
    res.status = NX_COMPLETED;
    return 0;
  endif;
  if not balanceDraft(draft: res)
     or not applyBalances(ctx: draft: res);
    return 0;
  endif;
  journalNo = insertJournal(ctx: draft: res);
  if journalNo = 0
     or not nxAssessRisk(ctx: draft: journalNo: res);
    return 0;
  endif;
  res.status = NX_POSTED;
  res.reference = 'NX' + %char(journalNo);
  return journalNo;
end-proc;

// Proves the business lines per currency, adds the inter-branch lines and proves the result per
// branch and currency. The first proof must come before the inter-branch lines, because they
// would hide a one-sided journal.
dcl-proc balanceDraft;
  dcl-pi *n ind;
    draft likeds(draft_t);
    res   likeds(result_t);
  end-pi;

  dcl-ds totals likeds(positions_t) inz(*likeds);
  dcl-ds positions likeds(positions_t) inz(*likeds);
  dcl-s businessLines int(10);
  dcl-s index int(10);
  dcl-s side char(1);

  businessLines = draft.lineCount;
  for index = 1 to businessLines;
    if draft.lines(index).amount < 0;
      nxFail(res: NXE_INTERNAL_ERROR: '': 'Negative journal line.');
      return *off;
    endif;
    addPosition(totals: '': draft.lines(index): draft);
    addPosition(positions: draft.lines(index).branchCode: draft.lines(index): draft);
  endfor;
  if draft.overflow;
    nxFail(res: NXE_INTERNAL_ERROR: '': 'The journal has too many lines.');
    return *off;
  endif;
  if not isBalanced(totals);
    nxFail(res: NXE_UNBALANCED_JOURNAL);
    return *off;
  endif;

  for index = 1 to positions.count;
    if positions.item(index).net > 0;
      side = NX_CREDIT;
    else;
      side = NX_DEBIT;
    endif;
    nxDraftGl(draft: positions.item(index).branchCode: NX_GL_INTERBRANCH:
              positions.item(index).currency: side: %abs(positions.item(index).net));
  endfor;

  clear positions;
  for index = 1 to draft.lineCount;
    addPosition(positions: draft.lines(index).branchCode: draft.lines(index): draft);
  endfor;
  if draft.overflow or not isBalanced(positions);
    nxFail(res: NXE_UNBALANCED_JOURNAL);
    return *off;
  endif;
  return *on;
end-proc;

// Adds a line to the net debit of its branch and currency. Positions stay sorted by branch, then
// currency, which is the order of the inter-branch lines.
dcl-proc addPosition;
  dcl-pi *n;
    positions  likeds(positions_t);
    branchCode varchar(3) const;
    line       likeds(journalLine_t) const;
    draft      likeds(draft_t);
  end-pi;

  dcl-s index int(10);
  dcl-s move int(10);
  dcl-s net like(money_t);

  net = line.amount;
  if line.side = NX_CREDIT;
    net = -line.amount;
  endif;

  for index = 1 to positions.count;
    if positions.item(index).branchCode = branchCode
       and positions.item(index).currency = line.currency;
      positions.item(index).net += net;
      return;
    endif;
    if positions.item(index).branchCode > branchCode
       or (positions.item(index).branchCode = branchCode
           and positions.item(index).currency > line.currency);
      leave;
    endif;
  endfor;

  if positions.count = MAX_POSITIONS;
    draft.overflow = *on;
    return;
  endif;
  for move = positions.count downto index;
    positions.item(move + 1) = positions.item(move);
  endfor;
  positions.count += 1;
  positions.item(index).branchCode = branchCode;
  positions.item(index).currency = line.currency;
  positions.item(index).net = net;
end-proc;

dcl-proc isBalanced;
  dcl-pi *n ind;
    positions likeds(positions_t) const;
  end-pi;

  dcl-s index int(10);

  for index = 1 to positions.count;
    if positions.item(index).net <> 0;
      return *off;
    endif;
  endfor;
  return *on;
end-proc;

// Changes the balance of every account line in posting order. The operation holds the locks.
dcl-proc applyBalances;
  dcl-pi *n ind;
    ctx   likeds(ctx_t) const;
    draft likeds(draft_t);
    res   likeds(result_t);
  end-pi;

  dcl-ds line likeds(journalLine_t);
  dcl-s initiated char(1);
  dcl-s netDebit like(money_t);
  dcl-s index int(10);
  dcl-s debited ind;

  exec sql
    select customer_initiated
      into :initiated
      from TXN_CODE
     where code = :draft.txnCode;
  if not nxSqlOk(sqlstate: sqlcode: 'read transaction code': res);
    return *off;
  endif;
  if sqlcode = 100;
    nxFail(res: NXE_INTERNAL_ERROR: '': 'Unknown transaction code.');
    return *off;
  endif;

  for index = 1 to draft.lineCount;
    line = draft.lines(index);
    if line.accountNo <> '';
      netDebit = line.amount;
      if line.side = NX_CREDIT;
        netDebit = -line.amount;
      endif;
      // Loans are assets and grow with debits. Deposits are liabilities and shrink.
      exec sql
        update ACCOUNT a
           set ledger_balance = ledger_balance
                 + case (select g.gl_class from GL_ACCOUNT g where g.code = a.control_gl)
                     when 'ASSET' then :netDebit else - :netDebit end,
               last_customer_txn_on = case when :initiated = 'Y' then date(:ctx.businessDate)
                                           else last_customer_txn_on end
         where account_no = :line.accountNo;
      if not nxSqlOk(sqlstate: sqlcode: 'update balance': res);
        return *off;
      endif;
      exec sql
        select ledger_balance
          into :line.balanceAfter
          from ACCOUNT
         where account_no = :line.accountNo;
      if not nxSqlOk(sqlstate: sqlcode: 'read new balance': res);
        return *off;
      endif;
      if sqlcode = 100;
        nxFail(res: NXE_INTERNAL_ERROR: '': 'The account is missing.');
        return *off;
      endif;
      draft.lines(index).balanceAfter = line.balanceAfter;
    endif;

    if line.side = NX_DEBIT and not debited;
      debited = *on;
      if nxFaultAt('HOLD_AFTER_DEBIT');
        holdJob();
      endif;
      if nxFaultAt('AFTER_DEBIT');
        nxFail(res: NXE_FAULT_INJECTED);
        return *off;
      endif;
    endif;
  endfor;
  return *on;
end-proc;

// Gives an operator time to end the job while a debit is written and not committed.
dcl-proc holdJob;
  dcl-c DELAY_COMMAND 'DLYJOB DLY(300)';

  nxLog('Holding after the first debit. End this job to test recovery.');
  runCommand(DELAY_COMMAND: %len(DELAY_COMMAND));
end-proc;

dcl-proc insertJournal;
  dcl-pi *n int(20);
    ctx   likeds(ctx_t) const;
    draft likeds(draft_t) const;
    res   likeds(result_t);
  end-pi;

  dcl-ds nullFlags qualified;
    checker    int(5);
    narrative  int(5);
    requestKey int(5);
    approval   int(5);
    correlated int(5);
    reversal   int(5);
    till       int(5);
    account    int(5);
  end-ds;
  dcl-ds line likeds(journalLine_t);
  dcl-s journalNo int(20);
  dcl-s reference like(id_t);
  dcl-s amount like(money_t);
  dcl-s postedAt timestamp;
  dcl-s index int(10);

  exec sql set :journalNo = next value for JOURNAL_NO_SEQ;
  if not nxSqlOk(sqlstate: sqlcode: 'next journal number': res);
    return 0;
  endif;

  for index = 1 to draft.lineCount;
    if draft.lines(index).side = NX_DEBIT
       and draft.lines(index).glCode <> NX_GL_INTERBRANCH
       and draft.lines(index).currency = draft.lines(1).currency;
      amount += draft.lines(index).amount;
    endif;
  endfor;
  line = draft.lines(1);
  reference = 'NX' + %char(journalNo);
  postedAt = nxNow();
  nullFlags.checker = nullWhen(ctx.checker = '');
  nullFlags.narrative = nullWhen(draft.narrative = '');
  nullFlags.requestKey = nullWhen(ctx.requestKey = '');
  nullFlags.approval = nullWhen(ctx.approvalId = '');
  nullFlags.correlated = nullWhen(ctx.correlationId = '');
  nullFlags.reversal = nullWhen(draft.reversalOf = 0);
  nullFlags.till = nullWhen(draft.tillId = '');

  exec sql
    insert into JOURNAL
           (journal_no, reference, txn_code, business_date, value_date, origin_branch, channel,
            maker, checker, narrative, request_key, approval_id, correlation_id, reversal_of,
            till_id, amount, currency, line_count, posted_at)
    values (:journalNo, :reference, :draft.txnCode, :ctx.businessDate, :ctx.businessDate,
            :draft.originBranch, :ctx.channel, :ctx.userId, :ctx.checker:nullFlags.checker,
            :draft.narrative:nullFlags.narrative, :ctx.requestKey:nullFlags.requestKey,
            :ctx.approvalId:nullFlags.approval, :ctx.correlationId:nullFlags.correlated,
            :draft.reversalOf:nullFlags.reversal, :draft.tillId:nullFlags.till, :amount,
            :line.currency, :draft.lineCount, :postedAt);
  if not nxSqlOk(sqlstate: sqlcode: 'insert journal': res);
    return 0;
  endif;

  // One statement per line, so the trigger that proves the balance sees every earlier line.
  for index = 1 to draft.lineCount;
    line = draft.lines(index);
    nullFlags.account = nullWhen(line.accountNo = '');
    exec sql
      insert into JOURNAL_LINE
             (journal_no, line_no, business_date, branch_code, gl_code, account_no, currency,
              dr_cr, amount, balance_after)
      values (:journalNo, :index, :ctx.businessDate, :line.branchCode, :line.glCode,
              :line.accountNo:nullFlags.account, :line.currency, :line.side, :line.amount,
              :line.balanceAfter:nullFlags.account);
    if not nxSqlOk(sqlstate: sqlcode: 'insert journal line': res);
      return 0;
    endif;
  endfor;
  return journalNo;
end-proc;

dcl-proc nullWhen;
  dcl-pi *n int(5);
    isNull ind const;
  end-pi;

  if isNull;
    return -1;
  endif;
  return 0;
end-proc;
