**free
ctl-opt nomain
        datfmt(*iso)
        decedit('0.')
        reqprexp(*require)
        option(*srcstmt: *nodebugio)
        text('Nexus400 manual journals');

/include 'qrpgleref/nxopsint.rpgleinc'
/include 'qrpgleref/nxrules.rpgleinc'

dcl-c MIN_LINES      2;
// More than the catalogue has currencies.
dcl-c MAX_CURRENCIES 10;

// An unbalanced journal is reported before a scale error, so the totals must see the decimals that
// money_t cuts. 500 amounts of 12 digits need 15 digits before the point, and 47 decimals leave
// one digit for the carry of an addition.
dcl-c TOTAL_TEXT 60;
dcl-s total_t packed(62: 47) template;

exec sql set option commit = *cs, naming = *sql, datfmt = *iso, closqlcsr = *endactgrp;

dcl-proc nxGlJournal export;
  dcl-pi *n;
    ctx     likeds(ctx_t);
    payload likeds(payload_t) const;
    res     likeds(result_t);
  end-pi;

  dcl-ds draft likeds(draft_t);
  dcl-s journalNo int(20);

  if not checkPlaces(payload: res);
    return;
  endif;
  nxDraftOpen(draft: 'GLJ': nxOriginBranch(ctx: ''): nxText(payload: 'narrative'));
  if not draftLines(payload: draft: res)
     or not checkBalance(payload: res)
     or not checkScales(payload: res)
     or not nxCheckVault(draft: 'lines': res);
    return;
  endif;

  // A journal can hold several currencies, so it has no authority amount.
  if nxAuthoriseService(ctx: payload: 'Manual journal with ' + %char(payload.rowCount)
                        + ' lines, ' + debitText(draft): res);
    journalNo = nxPost(ctx: draft: res);
  endif;
end-proc;

// Number of lines, then branch and currency of every line.
dcl-proc checkPlaces;
  dcl-pi *n ind;
    payload likeds(payload_t) const;
    res     likeds(result_t);
  end-pi;

  dcl-s branchCode like(ref_t);
  dcl-s known int(10);
  dcl-s index int(10);

  if payload.rowCount < MIN_LINES;
    nxFail(res: NXE_VALIDATION_FAILED: 'lines': 'A journal needs at least two lines.');
    return *off;
  endif;
  for index = 1 to payload.rowCount;
    branchCode = payload.rows(index).branch;
    exec sql
      select count(*)
        into :known
        from BRANCH
       where code = :branchCode;
    if not nxSqlOk(sqlstate: sqlcode: 'read branch': res);
      return *off;
    endif;
    if known = 0;
      nxFail(res: NXE_VALIDATION_FAILED: nxLineField(index: 'branch'): 'There is no such branch.');
      return *off;
    endif;
    if nxPostingScale(payload.rows(index).currency) = NXR_SCALE_UNKNOWN;
      nxFail(res: NXE_VALIDATION_FAILED: nxLineField(index: 'currency'):
             'There is no such currency.');
      return *off;
    endif;
  endfor;
  return *on;
end-proc;

// Drafts the lines as entered. A centralised GL account always posts at head office.
dcl-proc draftLines;
  dcl-pi *n ind;
    payload likeds(payload_t) const;
    draft   likeds(draft_t);
    res     likeds(result_t);
  end-pi;

  dcl-ds row likeds(row_t);
  dcl-s branchCode varchar(3);
  dcl-s centralised char(1);
  dcl-s index int(10);

  for index = 1 to payload.rowCount;
    row = payload.rows(index);
    exec sql
      select centralised
        into :centralised
        from GL_ACCOUNT
       where code = :row.gl
         and manual = 'Y';
    if not nxSqlOk(sqlstate: sqlcode: 'read GL account': res);
      return *off;
    endif;
    if sqlcode = 100;
      nxFail(res: NXE_GL_ACCOUNT_INVALID: nxLineField(index: 'gl'));
      return *off;
    endif;
    // The catalogue knows all three codes by now, so nothing is cut.
    branchCode = %subst(row.branch: 1: 3);
    if centralised = 'Y';
      branchCode = NX_CENTRAL;
    endif;
    nxDraftGl(draft: branchCode: %subst(row.gl: 1: 4): %subst(row.currency: 1: 3): row.side:
              row.amount);
  endfor;
  return *on;
end-proc;

dcl-proc checkBalance;
  dcl-pi *n ind;
    payload likeds(payload_t) const;
    res     likeds(result_t);
  end-pi;

  dcl-ds row likeds(row_t);
  dcl-s currencies like(ref_t) dim(MAX_CURRENCIES);
  dcl-s nets like(total_t) dim(MAX_CURRENCIES);
  dcl-s slot int(10);
  dcl-s index int(10);

  for index = 1 to payload.rowCount;
    row = payload.rows(index);
    slot = %lookup(row.currency: currencies);
    if slot = 0;
      slot = %lookup('': currencies);
      currencies(slot) = row.currency;
    endif;
    nets(slot) += netDebit(row);
  endfor;
  for slot = 1 to MAX_CURRENCIES;
    if nets(slot) <> 0;
      nxFail(res: NXE_UNBALANCED_JOURNAL: 'lines');
      return *off;
    endif;
  endfor;
  return *on;
end-proc;

dcl-proc netDebit;
  dcl-pi *n like(total_t);
    row likeds(row_t) const;
  end-pi;

  dcl-s amount like(total_t);

  amount = %dec(%subst(row.amountText: 1: %min(%len(row.amountText): TOTAL_TEXT)): 62: 47);
  if row.side = NX_CREDIT;
    return -amount;
  endif;
  return amount;
end-proc;

dcl-proc checkScales;
  dcl-pi *n ind;
    payload likeds(payload_t) const;
    res     likeds(result_t);
  end-pi;

  dcl-s index int(10);

  for index = 1 to payload.rowCount;
    if payload.rows(index).decimals > nxPostingScale(payload.rows(index).currency);
      nxFail(res: NXE_AMOUNT_SCALE: nxLineField(index: 'amount'));
      return *off;
    endif;
  endfor;
  return *on;
end-proc;

// Total of the debits in the currency of the first line, which is also the amount that lists show.
dcl-proc debitText;
  dcl-pi *n varchar(28);
    draft likeds(draft_t) const;
  end-pi;

  dcl-s index int(10);
  dcl-s total like(money_t);

  for index = 1 to draft.lineCount;
    if draft.lines(index).side = NX_DEBIT
       and draft.lines(index).currency = draft.lines(1).currency;
      total += draft.lines(index).amount;
    endif;
  endfor;
  return nxMoneyText(total) + ' ' + draft.lines(1).currency;
end-proc;
