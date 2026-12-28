**free
ctl-opt datfmt(*iso)
        decedit('0.')
        reqprexp(*no)
        option(*srcstmt: *nodebugio)
        text('Nexus400 posting inquiry, 5250');

dcl-f nxinq01d workstn indds(keys) sfile(LINESFL: rowNo);

/include 'qrpgleref/nxscreen.rpgleinc'
/include 'qrpgleref/nxerr.rpgleinc'

dcl-pi nxinq01 extpgm('NXINQ01');
  initialSearch char(20) const options(*nopass);
end-pi;

dcl-c PROGRAM 'NXINQ01';
dcl-c MAX_ROWS 1100;

dcl-ds keys qualified len(99);
  exit        ind pos(3);
  refresh     ind pos(5);
  cancel      ind pos(12);
  listShown   ind pos(31);
  listControl ind pos(32);
  listCleared ind pos(33);
  listEnded   ind pos(34);
  searchError ind pos(61);
  messageEnd  ind pos(90) inz(*on);
end-ds;

dcl-ds session likeds(session_t);
dcl-s rowNo zoned(4: 0);
dcl-s allowed ind;

exec sql set option commit = *cs, naming = *sql, datfmt = *iso, closqlcsr = *endactgrp;

PGMQ = PROGRAM;
clearLines();
allowed = nxOpenSession(session);
if not allowed;
  nxSay(PROGRAM: 'NXS0008');
else;
  USERID = session.userId;
  BRANCH = session.branchCode;
  BUSDATE = %char(session.businessDate: *iso);
  if %parms() >= %parmnum(initialSearch);
    SEARCH = initialSearch;
    if SEARCH <> '';
      searchPostings();
    endif;
  endif;
endif;

dow not keys.exit and not keys.cancel;
  write FOOT;
  write MSGCTL;
  exfmt LINECTL;
  nxClearMessages(PROGRAM);
  if not keys.exit and not keys.cancel;
    if allowed;
      searchPostings();
    else;
      nxSay(PROGRAM: 'NXS0008');
    endif;
  endif;
enddo;
*inlr = *on;
return;

dcl-proc clearLines;
  keys.listShown = *off;
  keys.listControl = *off;
  keys.listCleared = *on;
  write LINECTL;
  keys.listCleared = *off;
  keys.listControl = *on;
  keys.listEnded = *on;
  rowNo = 0;
end-proc;

dcl-proc searchPostings;
  dcl-s wanted varchar(20);
  dcl-s found ind;

  clearLines();
  keys.searchError = *off;
  clear INFO1;
  clear INFO2;
  wanted = %upper(%trim(SEARCH));
  if wanted = '';
    keys.searchError = *on;
    nxSay(PROGRAM: 'NXS0005');
    return;
  endif;

  if %subst(wanted + '  ': 1: 2) = 'NX';
    found = showJournal(wanted);
    if not found;
      nxSayError(PROGRAM: NXE_JOURNAL_NOT_FOUND);
    endif;
  else;
    found = showAccount(wanted);
    if not found;
      nxSayError(PROGRAM: NXE_ACCOUNT_NOT_FOUND);
    elseif rowNo = 0;
      nxSay(PROGRAM: 'NXS0006');
    endif;
  endif;
  keys.searchError = not found;
  // Showing an empty subfile is an error of the display file.
  keys.listShown = (rowNo > 0);
end-proc;

dcl-proc showJournal;
  dcl-pi *n ind;
    reference varchar(20) const;
  end-pi;

  dcl-s businessDate date(*iso);
  dcl-s heading varchar(66);
  dcl-s narrative varchar(78);
  dcl-s accountText char(20);
  dcl-s branchCode char(3);
  dcl-s glCode char(4);
  dcl-s side char(1);
  dcl-s lineNo int(10);
  dcl-s amount packed(14: 2);
  dcl-s balanceAfter packed(14: 2);
  dcl-s lineText char(44);

  exec sql
    select business_date,
           varchar(coalesce(txn_code concat '  ' concat journal_status concat '  maker '
                   concat maker concat coalesce('  checker ' concat checker, ''), ''), 66),
           varchar(substr(coalesce(narrative, ''), 1, 78), 78)
      into :businessDate, :heading, :narrative
      from V_JOURNAL
     where reference = :reference;
  if sqlcode < 0 or sqlcode = 100;
    return *off;
  endif;
  INFO1 = %char(businessDate: *iso) + '  ' + heading;
  INFO2 = narrative;
  HEAD1 = 'Branch GL';
  HEAD2 = 'Account';
  HEAD3 = 'Ln';

  // Each line shows the owner of its account or the name of its GL below the amounts.
  exec sql declare journalCursor cursor for
    select l.line_no, l.branch_code, l.gl_code, coalesce(l.account_no, ''), l.dr_cr,
           decimal(l.amount, 14, 2), decimal(coalesce(l.balance_after, 0), 14, 2),
           varchar(substr(coalesce(a.customer_name, g.name), 1, 44), 44)
      from V_JOURNAL_LINE l
      join GL_ACCOUNT g on g.code = l.gl_code
      left join V_ACCOUNT a on a.account_no = l.account_no
     where l.reference = :reference
     order by l.line_no;
  exec sql open journalCursor;
  dow sqlcode >= 0 and rowNo < MAX_ROWS;
    exec sql
      fetch next from journalCursor
       into :lineNo, :branchCode, :glCode, :accountText, :side, :amount, :balanceAfter,
            :lineText;
    // A positive code other than 100 is a warning, and the row is there.
    if sqlcode < 0 or sqlcode = 100;
      leave;
    endif;
    COL1 = branchCode + '    ' + glCode;
    COL2 = accountText;
    COL3 = %char(lineNo);
    addRow(side: amount: balanceAfter: lineText);
  enddo;
  exec sql close journalCursor;
  return *on;
end-proc;

dcl-proc showAccount;
  dcl-pi *n ind;
    accountNo varchar(20) const;
  end-pi;

  dcl-s heading varchar(78);
  dcl-s balances varchar(78);
  dcl-s businessDate date(*iso);
  dcl-s reference char(20);
  dcl-s txnCode char(3);
  dcl-s side char(1);
  dcl-s amount packed(14: 2);
  dcl-s balanceAfter packed(14: 2);
  dcl-s lineText char(44);

  exec sql
    select varchar(varchar(substr(customer_name, 1, 36), 36) concat '  ' concat product_code
                   concat '  ' concat account_status, 78),
           varchar('Ledger ' concat varchar(ledger_balance) concat '  Available '
                   concat varchar(available_balance) concat ' ' concat currency, 78)
      into :heading, :balances
      from V_ACCOUNT
     where account_no = :accountNo;
  if sqlcode < 0 or sqlcode = 100;
    return *off;
  endif;
  INFO1 = heading;
  INFO2 = balances;
  HEAD1 = 'Date';
  HEAD2 = 'Reference';
  HEAD3 = 'Txn';

  exec sql declare postingCursor cursor for
    select l.business_date, l.reference, l.txn_code, l.dr_cr, decimal(l.amount, 14, 2),
           decimal(coalesce(l.balance_after, 0), 14, 2),
           varchar(substr(coalesce(j.narrative, ''), 1, 44), 44)
      from V_JOURNAL_LINE l
      join V_JOURNAL j on j.journal_no = l.journal_no
     where l.account_no = :accountNo
     order by l.journal_no desc, l.line_no desc
     fetch first 1100 rows only;
  exec sql open postingCursor;
  dow sqlcode >= 0 and rowNo < MAX_ROWS;
    exec sql
      fetch next from postingCursor
       into :businessDate, :reference, :txnCode, :side, :amount, :balanceAfter, :lineText;
    // A positive code other than 100 is a warning, and the row is there.
    if sqlcode < 0 or sqlcode = 100;
      leave;
    endif;
    COL1 = %char(businessDate: *iso);
    COL2 = reference;
    COL3 = txnCode;
    addRow(side: amount: balanceAfter: lineText);
  enddo;
  exec sql close postingCursor;
  return *on;
end-proc;

dcl-proc addRow;
  dcl-pi *n;
    side         char(1) const;
    amount       packed(14: 2) const;
    balanceAfter packed(14: 2) const;
    text         char(44) const;
  end-pi;

  clear DEBIT;
  clear CREDIT;
  if side = NX_DEBIT;
    DEBIT = amount;
  else;
    CREDIT = amount;
  endif;
  BALANCE = balanceAfter;
  LINETEXT = text;
  rowNo += 1;
  write LINESFL;
end-proc;
