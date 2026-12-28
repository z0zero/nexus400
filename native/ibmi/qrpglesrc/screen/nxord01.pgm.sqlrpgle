**free
ctl-opt datfmt(*iso)
        decedit('0.')
        reqprexp(*no)
        option(*srcstmt: *nodebugio)
        text('Nexus400 orders in doubt, 5250');

dcl-f nxord01d workstn indds(keys) sfile(ORDSFL: rowNo);

/include 'qrpgleref/nxscreen.rpgleinc'
/include 'qrpgleref/nxcore.rpgleinc'

dcl-c PROGRAM 'NXORD01';
dcl-c MAX_ROWS 500;

dcl-c OPT_SETTLED  '1';
dcl-c OPT_REJECTED '4';
dcl-c OPT_DISPLAY  '5';

dcl-ds keys qualified len(99);
  exit        ind pos(3);
  refresh     ind pos(5);
  confirm     ind pos(10);
  cancel      ind pos(12);
  listShown   ind pos(31);
  listControl ind pos(32);
  listCleared ind pos(33);
  listEnded   ind pos(34);
  resolving   ind pos(41);
  messageEnd  ind pos(90) inz(*on);
end-ds;

dcl-ds session likeds(session_t);
dcl-s rowNo zoned(4: 0);
dcl-s chosenOrder like(id_t);
dcl-s chosenOption char(1);

exec sql set option commit = *cs, naming = *sql, datfmt = *iso, closqlcsr = *endactgrp;

PGMQ = PROGRAM;
if nxOpenSession(session);
  USERID = session.userId;
  BRANCH = session.branchCode;
  BUSDATE = %char(session.businessDate: *iso);
endif;
loadOrders();

dow not keys.exit and not keys.cancel;
  write FOOT;
  write MSGCTL;
  exfmt ORDCTL;
  nxClearMessages(PROGRAM);
  if keys.exit or keys.cancel;
    leave;
  endif;
  if not keys.refresh and takeChoice(chosenOrder: chosenOption);
    workWithOrder(chosenOrder: chosenOption);
    // F12 on the form leads back to the list.
    keys.cancel = *off;
  endif;
  loadOrders();
enddo;
*inlr = *on;
return;

// Orders without a final answer, and settled ones that the rail rejected afterwards. A character of
// the texts has up to four bytes, so they are cut to the width of the screen by characters.
dcl-proc loadOrders;
  dcl-ds row qualified;
    orderId   like(id_t);
    rail      char(6);
    status    char(8);
    accountNo char(12);
    amount    packed(14: 2);
    payee     varchar(120);
    answer    varchar(128);
  end-ds;

  keys.listShown = *off;
  keys.listControl = *off;
  keys.listCleared = *on;
  write ORDCTL;
  keys.listCleared = *off;
  keys.listControl = *on;
  keys.listEnded = *on;
  rowNo = 0;
  if session.userId = '';
    nxSay(PROGRAM: 'NXS0008');
    return;
  endif;

  exec sql declare orderCursor cursor for
    select o.order_id, o.rail, o.order_status, o.account_no, decimal(o.amount, 14, 2),
           varchar(left(o.beneficiary_name, 30), 120),
           varchar(left(coalesce(o.adapter_message, ''), 32), 128)
      from V_PAYMENT_ORDER o
     where (o.order_status in ('SENT', 'IN_DOUBT')
            or (o.order_status = 'SETTLED'
                and exists (select 1
                              from V_EXCEPTION e
                             where e.exception_type = 'RAIL_MISMATCH'
                               and e.exception_status = 'OPEN'
                               and e.source_ref = o.order_id)))
       and exists (select 1
                     from APP_USER u
                     join ROLE_PERMISSION p on p.role_code = u.role_code
                    where u.user_id = :session.userId
                      and p.permission_code = 'journal:read')
     order by o.created_at, o.order_id
     fetch first 500 rows only;
  exec sql open orderCursor;
  dow sqlcode >= 0 and rowNo < MAX_ROWS;
    exec sql fetch next from orderCursor into :row;
    // A positive code other than 100 is a warning, such as a character without an equivalent in the
    // CCSID of the job. The row is there.
    if sqlcode < 0 or sqlcode = 100;
      leave;
    endif;
    OPT = '';
    ORDID = row.orderId;
    ORDNO = row.orderId;
    RAIL = row.rail;
    ORDSTS = row.status;
    PAYER = row.accountNo;
    AMOUNT = row.amount;
    PAYEE = row.payee;
    SHORTANS = row.answer;
    rowNo += 1;
    write ORDSFL;
  enddo;
  if sqlcode < 0 or rowNo = MAX_ROWS;
    nxSay(PROGRAM: 'NXS0019');
  endif;
  exec sql close orderCursor;
  // Showing an empty subfile is an error of the display file.
  keys.listShown = (rowNo > 0);
end-proc;

// The first marked order. *off without a mark or with an option that does not exist.
dcl-proc takeChoice;
  dcl-pi *n ind;
    orderId like(id_t);
    option  char(1);
  end-pi;

  if not keys.listShown;
    return *off;
  endif;
  readc ORDSFL;
  dow not %eof(nxord01d);
    if OPT <> '';
      orderId = %trim(ORDID);
      option = OPT;
      if option = OPT_SETTLED or option = OPT_REJECTED or option = OPT_DISPLAY;
        return *on;
      endif;
      nxSay(PROGRAM: 'NXS0017');
      return *off;
    endif;
    readc ORDSFL;
  enddo;
  return *off;
end-proc;

dcl-proc workWithOrder;
  dcl-pi *n;
    orderId like(id_t) const;
    option  char(1) const;
  end-pi;

  dcl-s requestKey varchar(64);

  if not showOrder(orderId);
    nxSayError(PROGRAM: NXE_NOT_FOUND);
    return;
  endif;
  prepareForm(option);
  // One key for the form, so that F10 repeats the same request. A later form may take a new key,
  // even after an unknown outcome: an order is closed only once.
  requestKey = nxNewRequestKey();

  dow *on;
    write MSGCTL;
    exfmt ORDFORM;
    nxClearMessages(PROGRAM);
    if keys.exit or keys.cancel or not keys.resolving;
      return;
    endif;
    if not keys.confirm;
      nxSay(PROGRAM: 'NXS0018');
    elseif requestResolution(orderId: option: requestKey);
      return;
    endif;
  enddo;
end-proc;

dcl-proc showOrder;
  dcl-pi *n ind;
    orderId like(id_t) const;
  end-pi;

  dcl-ds row qualified;
    rail        char(6);
    status      char(8);
    accountNo   char(12);
    amount      packed(14: 2);
    fee         packed(14: 2);
    bank        varchar(200);
    toAccountNo varchar(200);
    beneficiary varchar(200);
    answer      varchar(200);
    reference   char(20);
    maker       char(10);
    createdAt   char(16);
  end-ds;

  exec sql
    select rail, order_status, account_no, decimal(amount, 14, 2), decimal(fee, 14, 2),
           varchar(left(to_bank, 50), 200), varchar(left(to_account_no, 50), 200),
           varchar(left(beneficiary_name, 50), 200),
           varchar(left(coalesce(adapter_message, ''), 50), 200), reference, maker,
           varchar(varchar_format(created_at, 'YYYY-MM-DD HH24:MI'), 16)
      into :row
      from V_PAYMENT_ORDER
     where order_id = :orderId;
  if sqlcode < 0 or sqlcode = 100;
    return *off;
  endif;
  ORDID = orderId;
  RAIL = row.rail;
  ORDSTS = row.status;
  PAYER = row.accountNo;
  AMOUNT = row.amount;
  FEE = row.fee;
  TOBANK = row.bank;
  TOACCT = row.toAccountNo;
  BENEFNAME = row.beneficiary;
  ANSWER = row.answer;
  REFNO = row.reference;
  MAKER = row.maker;
  CREATED = row.createdAt;
  return *on;
end-proc;

dcl-proc prepareForm;
  dcl-pi *n;
    option char(1) const;
  end-pi;

  keys.resolving = (option <> OPT_DISPLAY);
  select;
    when option = OPT_SETTLED;
      TITLE = 'Settle order';
      INTRO = 'Press F10 to ask for approval. The payment is then booked as settled.';
    when option = OPT_REJECTED;
      TITLE = 'Reject order';
      INTRO = 'Press F10 to ask for approval. The payer then gets amount and fee back.';
    other;
      TITLE = 'Display order';
      INTRO = 'Press Enter to continue.';
  endsl;
end-proc;

// The gate decides whether the order can be resolved and by whom. *on when the request is stored.
dcl-proc requestResolution;
  dcl-pi *n ind;
    orderId    like(id_t) const;
    option     char(1) const;
    requestKey varchar(64) const;
  end-pi;

  dcl-ds answer likeds(answer_t);
  dcl-s outcome varchar(8) inz('REJECTED');

  if option = OPT_SETTLED;
    outcome = 'SETTLED';
  endif;
  nxSendCommand(session: 'ORDER_RESOLVE': requestKey:
                '{"orderId":' + nxJsonString(orderId) + ',"outcome":"' + outcome + '"}': answer);

  select;
    when answer.status = '';
      nxSay(PROGRAM: 'NXS0011');
      return *off;
    when answer.status = NX_PENDING;
      nxSay(PROGRAM: 'NXS0003': answer.approvalId);
      return *on;
    other;
      nxSay(PROGRAM: answer.errorCode);
      return *off;
  endsl;
end-proc;
