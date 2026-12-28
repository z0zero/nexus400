**free
ctl-opt datfmt(*iso)
        decedit('0.')
        reqprexp(*no)
        option(*srcstmt: *nodebugio)
        text('Nexus400 internal transfer, 5250');

dcl-f nxtrf01d workstn indds(keys) sfile(ACCSFL: rowNo);

/include 'qrpgleref/nxscreen.rpgleinc'
/include 'qrpgleref/nxcore.rpgleinc'

// The message subfile reads the queue of the main procedure, which has the name of the module.
dcl-c PROGRAM 'NXTRF01';
dcl-c PROMPT_ROWS 200;

dcl-ds keys qualified len(99);
  exit        ind pos(3);
  prompt      ind pos(4);
  refresh     ind pos(5);
  inquiry     ind pos(9);
  confirm     ind pos(10);
  cancel      ind pos(12);
  listShown   ind pos(31);
  listControl ind pos(32);
  listCleared ind pos(33);
  listEnded   ind pos(34);
  debitError  ind pos(61);
  creditError ind pos(62);
  amountError ind pos(63);
  textError   ind pos(64);
  messageEnd  ind pos(90) inz(*on);
end-ds;

dcl-ds session likeds(session_t);
dcl-ds answer likeds(answer_t);
dcl-s rowNo zoned(4: 0);
dcl-s screen varchar(7) inz('ENTRY');
dcl-s requestKey varchar(64);
// The last request ended without an answer and may have been posted.
dcl-s outcomeUnknown ind;

exec sql set option commit = *cs, naming = *sql, datfmt = *iso, closqlcsr = *endactgrp;

PGMQ = PROGRAM;
if not nxOpenSession(session);
  nxSay(PROGRAM: 'NXS0008');
else;
  USERID = session.userId;
  BRANCH = session.branchCode;
  BUSDATE = %char(session.businessDate: *iso);
endif;

dow screen <> '';
  select;
    when screen = 'ENTRY';
      enterTransfer();
    when screen = 'CONFIRM';
      confirmTransfer();
    when screen = 'RECEIPT';
      showReceipt();
  endsl;
  if keys.exit;
    screen = '';
  endif;
enddo;
*inlr = *on;
return;

dcl-proc enterTransfer;
  write MSGCTL;
  exfmt ENTRY;
  nxClearMessages(PROGRAM);
  clearErrors();
  select;
    when keys.exit;
      return;
    when keys.cancel;
      screen = '';
    when keys.refresh;
      clearForm();
    when keys.inquiry;
      nxInquiryProgram();
    when keys.prompt;
      promptAccount();
    when session.userId = '';
      nxSay(PROGRAM: 'NXS0008');
    other;
      if checkEntry();
        // With the key of the unanswered request, the same transfer returns the first result and a
        // changed one is refused if the first was posted. A new key could post it twice.
        if not outcomeUnknown;
          requestKey = nxNewRequestKey();
        endif;
        screen = 'CONFIRM';
      endif;
  endsl;
end-proc;

dcl-proc clearErrors;
  keys.debitError = *off;
  keys.creditError = *off;
  keys.amountError = *off;
  keys.textError = *off;
end-proc;

dcl-proc clearForm;
  clear DEBITACCT;
  clear DEBITNAME;
  clear CREDITACCT;
  clear CREDITNAME;
  clear AMOUNT;
  clear CURRENCY;
  clear DESCR;
end-proc;

// Finds names and formats for the confirmation. The gate alone decides whether the transfer is
// allowed, so no rule is repeated here.
dcl-proc checkEntry;
  dcl-pi *n ind end-pi;

  dcl-s amountText varchar(15);
  dcl-s creditCurrency char(3);

  if not readAccount(DEBITACCT: DEBITNAME: CURRENCY);
    keys.debitError = *on;
    nxSayError(PROGRAM: NXE_ACCOUNT_NOT_FOUND);
    return *off;
  endif;
  if not readAccount(CREDITACCT: CREDITNAME: creditCurrency);
    keys.creditError = *on;
    nxSayError(PROGRAM: NXE_ACCOUNT_NOT_FOUND);
    return *off;
  endif;

  amountText = %trim(AMOUNT);
  monitor;
    if amountText = '' or %check('0123456789.': amountText) > 0;
      keys.amountError = *on;
    else;
      AMOUNTOUT = %dec(amountText: 14: 2);
      // The confirmation must not show a smaller amount than the one that is sent.
      keys.amountError = (%dec(amountText: 30: 14) <> AMOUNTOUT);
    endif;
  on-error *program;
    keys.amountError = *on;
  endmon;
  if keys.amountError;
    nxSay(PROGRAM: 'NXS0009');
    return *off;
  endif;

  FEE = readFee(CURRENCY);
  DESCR1 = %subst(DESCR: 1: 50);
  DESCR2 = %subst(DESCR: 51: 50);
  DESCR3 = %subst(DESCR: 101: 40);
  return *on;
end-proc;

dcl-proc readAccount;
  dcl-pi *n ind;
    accountNo    char(12) const;
    customerName char(36);
    currencyCode char(3);
  end-pi;

  dcl-s wanted varchar(12);

  customerName = '';
  wanted = %trim(accountNo);
  exec sql
    select varchar(substr(customer_name, 1, 36), 36), currency
      into :customerName, :currencyCode
      from V_ACCOUNT
     where account_no = :wanted;
  return (sqlcode >= 0 and sqlcode <> 100);
end-proc;

dcl-proc readFee;
  dcl-pi *n packed(14: 2);
    currencyCode char(3) const;
  end-pi;

  dcl-s fee packed(14: 2);

  exec sql
    select decimal(amount, 14, 2)
      into :fee
      from SERVICE_FEE
     where fee_code = 'TRANSFER_INTERNAL'
       and currency = :currencyCode;
  if sqlcode < 0 or sqlcode = 100;
    return 0;
  endif;
  return fee;
end-proc;

dcl-proc confirmTransfer;
  write MSGCTL;
  exfmt CONFIRM;
  nxClearMessages(PROGRAM);
  select;
    when keys.exit;
      return;
    when keys.cancel;
      screen = 'ENTRY';
    when keys.confirm;
      postTransfer();
    other;
      nxSay(PROGRAM: 'NXS0001');
  endsl;
end-proc;

dcl-proc postTransfer;
  dcl-s payload varchar(4000) ccsid(*utf8);

  payload = '{"fromAccountNo":' + nxJsonString(%trim(DEBITACCT))
          + ',"toAccountNo":' + nxJsonString(%trim(CREDITACCT))
          + ',"amount":' + nxJsonString(%trim(AMOUNT));
  if DESCR <> '';
    payload += ',"narrative":' + nxJsonString(%trim(DESCR));
  endif;
  payload += '}';
  nxSendCommand(session: 'TRANSFER_INTERNAL': requestKey: payload: answer);
  outcomeUnknown = (answer.status = '');

  select;
    when outcomeUnknown;
      nxSay(PROGRAM: 'NXS0011');
      return;
    when answer.status = NX_POSTED and answer.replayed;
      nxSay(PROGRAM: 'NXS0010': answer.reference);
    when answer.status = NX_POSTED;
      nxSay(PROGRAM: 'NXS0002': answer.reference);
    when answer.status = NX_PENDING;
      nxSay(PROGRAM: 'NXS0003': answer.approvalId);
    other;
      nxSay(PROGRAM: answer.errorCode);
      markField(answer.errorField);
      screen = 'ENTRY';
      return;
  endsl;
  STATUSTXT = answer.status;
  REFNO = answer.reference;
  APPROVALNO = answer.approvalId;
  REQKEY = requestKey;
  screen = 'RECEIPT';
end-proc;

dcl-proc markField;
  dcl-pi *n;
    field varchar(64) const;
  end-pi;

  select;
    when field = 'fromAccountNo';
      keys.debitError = *on;
    when field = 'toAccountNo';
      keys.creditError = *on;
    when field = 'amount';
      keys.amountError = *on;
    when field = 'narrative';
      keys.textError = *on;
  endsl;
end-proc;

dcl-proc showReceipt;
  write MSGCTL;
  exfmt RECEIPT;
  nxClearMessages(PROGRAM);
  select;
    when keys.exit;
      return;
    when keys.cancel;
      screen = '';
    when keys.inquiry;
      nxInquiryProgram(REFNO);
    other;
      clearForm();
      screen = 'ENTRY';
  endsl;
end-proc;

// F4 fills the account field that holds the cursor. Elsewhere on the screen it has no meaning.
dcl-proc promptAccount;
  dcl-s target varchar(10);

  target = %trim(CSRFLD);
  if target <> 'DEBITACCT' and target <> 'CREDITACCT';
    nxSay(PROGRAM: 'NXS0004');
    return;
  endif;

  clear FILTER;
  dow *on;
    loadAccounts();
    write ACCFOOT;
    write MSGCTL;
    exfmt ACCCTL;
    nxClearMessages(PROGRAM);
    if keys.exit or keys.cancel;
      return;
    endif;
    if keys.listShown and takeChoice(target);
      return;
    endif;
  enddo;
end-proc;

dcl-proc loadAccounts;
  dcl-s pattern varchar(24);
  dcl-s number char(12);
  dcl-s customerName char(30);
  dcl-s currencyCode char(3);
  dcl-s available packed(14: 2);

  keys.listShown = *off;
  keys.listControl = *off;
  keys.listCleared = *on;
  write ACCCTL;
  keys.listCleared = *off;
  keys.listControl = *on;
  rowNo = 0;

  pattern = '%' + %trim(FILTER) + '%';
  exec sql declare accountCursor cursor for
    select account_no, varchar(substr(customer_name, 1, 30), 30), currency,
           decimal(available_balance, 14, 2)
      from V_ACCOUNT
     where product_kind in ('SAVINGS', 'GIRO')
       and account_status <> 'CLOSED'
       and (upper(customer_name) like upper(:pattern) or account_no like :pattern)
     order by account_no
     fetch first 200 rows only;
  exec sql open accountCursor;
  dow sqlcode >= 0 and rowNo < PROMPT_ROWS;
    exec sql
      fetch next from accountCursor into :number, :customerName, :currencyCode, :available;
    // A positive code other than 100 is a warning, and the row is there.
    if sqlcode < 0 or sqlcode = 100;
      leave;
    endif;
    rowNo += 1;
    SEL = '';
    PKACCT = number;
    PKNAME = customerName;
    PKCCY = currencyCode;
    PKAVAIL = available;
    write ACCSFL;
  enddo;
  exec sql close accountCursor;
  // Showing an empty subfile is an error of the display file.
  keys.listShown = (rowNo > 0);
  keys.listEnded = *on;
end-proc;

dcl-proc takeChoice;
  dcl-pi *n ind;
    target varchar(10) const;
  end-pi;

  readc ACCSFL;
  dow not %eof(nxtrf01d);
    if SEL <> '';
      if target = 'DEBITACCT';
        DEBITACCT = PKACCT;
        DEBITNAME = PKNAME;
      else;
        CREDITACCT = PKACCT;
        CREDITNAME = PKNAME;
      endif;
      return *on;
    endif;
    readc ACCSFL;
  enddo;
  return *off;
end-proc;
