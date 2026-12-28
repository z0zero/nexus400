**free
ctl-opt nomain
        datfmt(*iso)
        decedit('0.')
        reqprexp(*require)
        option(*srcstmt: *nodebugio)
        text('Nexus400 end of year');

/include 'qrpgleref/nxbchint.rpgleinc'

// The net debit balance of one income or expense account.
dcl-ds balance_t qualified template inz;
  branchCode varchar(3);
  currency   varchar(3);
  glCode     varchar(4);
  net        packed(19: 2);
end-ds;

exec sql set option commit = *cs, naming = *sql, datfmt = *iso, closqlcsr = *endactgrp;

// The cursor starts with the first branch and currency that has a balance. The closing journal
// brings its balances to zero, so the next transaction starts with the next group.
dcl-proc nxCloseProfit export;
  dcl-pi *n ind;
    ctx   likeds(ctx_t) const;
    run   likeds(run_t) const;
    tally likeds(tally_t);
    res   likeds(result_t);
  end-pi;

  dcl-ds balance likeds(balance_t) inz(*likeds);
  dcl-ds group likeds(balance_t) inz(*likeds);
  dcl-ds draft likeds(draft_t);

  nxDraftOpen(draft: 'YEC': NX_CENTRAL: '');
  exec sql declare profitCursor cursor for
    select l.branch_code, l.currency, l.gl_code,
           sum(case l.dr_cr when 'D' then l.amount else - l.amount end)
      from JOURNAL_LINE l
      join GL_ACCOUNT g on g.code = l.gl_code
     where g.gl_class in ('INCOME', 'EXPENSE')
     group by l.branch_code, l.currency, g.gl_class, l.gl_code
    having sum(case l.dr_cr when 'D' then l.amount else - l.amount end) <> 0
     order by l.branch_code, l.currency, case g.gl_class when 'INCOME' then 1 else 2 end,
              l.gl_code
     for read only;
  exec sql open profitCursor;
  if not nxSqlOk(sqlstate: sqlcode: 'open profit': res);
    return *off;
  endif;
  dow *on;
    exec sql fetch next from profitCursor into :balance;
    if sqlcode < 0 or sqlcode = 100;
      leave;
    endif;
    if tally.items = 0;
      group.branchCode = balance.branchCode;
      group.currency = balance.currency;
    elseif balance.branchCode <> group.branchCode or balance.currency <> group.currency;
      tally.more = *on;
      leave;
    endif;
    clearBalance(draft: balance.branchCode: balance.glCode: balance.currency: balance.net);
    group.net += balance.net;
    tally.items += 1;
  enddo;
  if not nxSqlOk(sqlstate: sqlcode: 'fetch profit': res);
    return *off;
  endif;
  exec sql close profitCursor;
  if tally.items = 0;
    return *on;
  endif;

  // The accounts were credited with group.net in total, so the result account takes the debit.
  clearBalance(draft: group.branchCode: NX_GL_RETAINED: group.currency: - group.net);
  return postClosing(ctx: run: group: draft: tally: res);
end-proc;

// Adds the line that takes a net debit balance to zero.
dcl-proc clearBalance;
  dcl-pi *n;
    draft      likeds(draft_t);
    branchCode varchar(3) const;
    glCode     varchar(4) const;
    currency   varchar(3) const;
    net        like(money_t) const;
  end-pi;

  if net > 0;
    nxDraftGl(draft: branchCode: glCode: currency: NX_CREDIT: net);
  else;
    nxDraftGl(draft: branchCode: glCode: currency: NX_DEBIT: - net);
  endif;
end-proc;

dcl-proc postClosing;
  dcl-pi *n ind;
    ctx   likeds(ctx_t) const;
    run   likeds(run_t) const;
    group likeds(balance_t) const;
    draft likeds(draft_t);
    tally likeds(tally_t);
    res   likeds(result_t);
  end-pi;

  dcl-s journalNo int(20);

  journalNo = nxPost(ctx: draft: res);
  if journalNo = 0;
    return *off;
  endif;
  tally.journals = 1;
  exec sql
    insert into YEAR_END_CLOSE (business_date, branch_code, currency, journal_no)
    values (:run.businessDate, :group.branchCode, :group.currency, :journalNo);
  return nxSqlOk(sqlstate: sqlcode: 'insert year end': res);
end-proc;
