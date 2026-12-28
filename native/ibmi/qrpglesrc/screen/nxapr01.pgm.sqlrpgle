**free
ctl-opt datfmt(*iso)
        decedit('0.')
        reqprexp(*no)
        option(*srcstmt: *nodebugio)
        text('Nexus400 approvals, 5250');

dcl-f nxapr01d workstn indds(keys) sfile(REQSFL: rowNo);

/include 'qrpgleref/nxscreen.rpgleinc'
/include 'qrpgleref/nxcore.rpgleinc'

dcl-c PROGRAM 'NXAPR01';
dcl-c MAX_ROWS 500;

dcl-c OPT_APPROVE '1';
dcl-c OPT_REJECT  '4';
dcl-c OPT_DISPLAY '5';

dcl-ds keys qualified len(99);
  exit        ind pos(3);
  refresh     ind pos(5);
  confirm     ind pos(10);
  cancel      ind pos(12);
  listShown   ind pos(31);
  listControl ind pos(32);
  listCleared ind pos(33);
  listEnded   ind pos(34);
  readAgain   ind pos(36);
  deciding    ind pos(41);
  rejecting   ind pos(42);
  reasonError ind pos(61);
  optionError ind pos(62);
  messageEnd  ind pos(90) inz(*on);
end-ds;

// Requests that the user marked, in the order of the list.
dcl-ds choices qualified;
  count int(10) inz(0);
  dcl-ds items dim(MAX_ROWS);
    approvalId like(id_t);
    option     char(1);
  end-ds;
end-ds;

dcl-ds session likeds(session_t);
dcl-s rowNo zoned(4: 0);
// *off for a user who may read only the requests that they made.
dcl-s readsAll ind;

exec sql set option commit = *cs, naming = *sql, datfmt = *iso, closqlcsr = *endactgrp;

PGMQ = PROGRAM;
if not nxOpenSession(session);
  nxSay(PROGRAM: 'NXS0008');
else;
  USERID = session.userId;
  BRANCH = session.branchCode;
  BUSDATE = %char(session.businessDate: *iso);
  readScope();
endif;
loadRequests();

dow not keys.exit and not keys.cancel;
  write FOOT;
  write MSGCTL;
  exfmt REQCTL;
  nxClearMessages(PROGRAM);
  select;
    when keys.exit or keys.cancel;
      leave;
    when session.userId = '';
      nxSay(PROGRAM: 'NXS0008');
    when keys.refresh;
      loadRequests();
    when takeOptions();
      openChoices();
      loadRequests();
  endsl;
enddo;
*inlr = *on;
return;

// The list starts with the branch whose requests the user can decide.
dcl-proc readScope;
  dcl-s scope varchar(6);
  dcl-s granted int(10);

  exec sql
    select r.scope,
           (select count(*)
              from ROLE_PERMISSION p
             where p.role_code = u.role_code
               and p.permission_code = 'approval:read')
      into :scope, :granted
      from APP_USER u
      join APP_ROLE r on r.code = u.role_code
     where u.user_id = :session.userId;
  if sqlcode <> 0;
    return;
  endif;
  readsAll = (granted > 0);
  if scope = 'BRANCH';
    BRSEL = session.branchCode;
  endif;
end-proc;

dcl-proc loadRequests;
  dcl-ds row qualified;
    approvalId like(id_t);
    operation  char(18);
    branchCode char(3);
    maker      char(10);
    amount     packed(14: 2);
    currency   char(3);
    summary    char(72);
  end-ds;
  dcl-s wantedBranch varchar(3);
  dcl-s anyMaker char(1);

  keys.listShown = *off;
  keys.listControl = *off;
  keys.listCleared = *on;
  write REQCTL;
  keys.listCleared = *off;
  keys.listControl = *on;
  keys.listEnded = *on;
  keys.optionError = *off;
  keys.readAgain = *off;
  rowNo = 0;

  wantedBranch = %trim(BRSEL);
  anyMaker = readsAll;
  exec sql declare requestCursor cursor for
    select approval_id, varchar(substr(operation, 1, 18), 18), origin_branch, maker,
           decimal(coalesce(amount, 0), 14, 2), coalesce(currency, ''),
           varchar(substr(request_summary, 1, 72), 72)
      from V_APPROVAL
     where approval_status = 'PENDING'
       and (origin_branch = :wantedBranch or :wantedBranch = '')
       and (maker = :session.userId or :anyMaker = '1')
     order by requested_at, approval_id
     fetch first 500 rows only;
  exec sql open requestCursor;
  dow sqlcode >= 0 and rowNo < MAX_ROWS;
    exec sql fetch next from requestCursor into :row;
    // A positive code other than 100 is a warning, such as a character without an equivalent in the
    // CCSID of the job. The row is there.
    if sqlcode < 0 or sqlcode = 100;
      leave;
    endif;
    OPT = '';
    APPRID = row.approvalId;
    APPRNO = row.approvalId;
    OPERATN = row.operation;
    ORIGIN = row.branchCode;
    MAKER = row.maker;
    AMOUNT = row.amount;
    CURRENCY = row.currency;
    SUMMLINE = row.summary;
    rowNo += 1;
    write REQSFL;
  enddo;
  if sqlcode < 0 or rowNo = MAX_ROWS;
    nxSay(PROGRAM: 'NXS0016');
  endif;
  exec sql close requestCursor;
  // Showing an empty subfile is an error of the display file.
  keys.listShown = (rowNo > 0);
end-proc;

// Collects the marked requests. With a wrong option nothing is opened and the answer is *off: the
// row is highlighted and all options stay on the list.
dcl-proc takeOptions;
  dcl-pi *n ind end-pi;

  dcl-s wrongRequest like(id_t);

  choices.count = 0;
  if not keys.listShown;
    return *on;
  endif;

  readc REQSFL;
  dow not %eof(nxapr01d);
    keys.optionError = (OPT <> '' and OPT <> OPT_APPROVE and OPT <> OPT_REJECT
                        and OPT <> OPT_DISPLAY);
    keys.readAgain = (OPT <> '');
    update REQSFL;
    if keys.optionError and wrongRequest = '';
      wrongRequest = %trim(APPRID);
    endif;
    if OPT <> '';
      choices.count += 1;
      choices.items(choices.count).approvalId = %trim(APPRID);
      choices.items(choices.count).option = OPT;
    endif;
    readc REQSFL;
  enddo;

  if wrongRequest <> '';
    nxSay(PROGRAM: 'NXS0014': wrongRequest);
    return *off;
  endif;
  return *on;
end-proc;

// F3 and F12 on a request also skip the requests that follow it.
dcl-proc openChoices;
  dcl-s i int(10);

  for i = 1 to choices.count;
    openRequest(choices.items(i).approvalId: choices.items(i).option);
    if keys.exit;
      return;
    endif;
    if keys.cancel;
      keys.cancel = *off;
      return;
    endif;
  endfor;
end-proc;

dcl-proc openRequest;
  dcl-pi *n;
    approvalId like(id_t) const;
    option     char(1) const;
  end-pi;

  // A new form may take a new key even after an unknown outcome: a request is decided only once.
  dcl-s requestKey varchar(64);

  if not showRequest(approvalId);
    nxSayError(PROGRAM: NXE_NOT_FOUND);
    return;
  endif;
  prepareForm(option);

  dow *on;
    write MSGCTL;
    exfmt REQUEST;
    nxClearMessages(PROGRAM);
    keys.reasonError = *off;
    select;
      when keys.exit or keys.cancel or not keys.deciding;
        return;
      when keys.confirm;
        if requestKey = '';
          requestKey = nxNewRequestKey();
        endif;
        if sendDecision(approvalId: requestKey);
          return;
        endif;
      other;
        nxSay(PROGRAM: 'NXS0015');
    endsl;
  enddo;
end-proc;

dcl-proc showRequest;
  dcl-pi *n ind;
    approvalId like(id_t) const;
  end-pi;

  dcl-ds request qualified;
    operation   char(18);
    branchCode  char(3);
    maker       char(10);
    makerName   char(36);
    amount      packed(14: 2);
    currency    char(3);
    requestedAt char(16);
    policy      varchar(16);
    summary1    char(70);
    summary2    char(70);
    summary3    char(60);
  end-ds;

  exec sql
    select varchar(substr(a.operation, 1, 18), 18), a.origin_branch, a.maker,
           varchar(substr(u.name, 1, 36), 36),
           decimal(coalesce(a.amount, 0), 14, 2), coalesce(a.currency, ''),
           varchar(varchar_format(a.requested_at, 'YYYY-MM-DD HH24:MI'), 16), a.policy_reason,
           varchar(substr(a.request_summary, 1, 70), 70),
           varchar(substr(a.request_summary, 71, 70), 70),
           varchar(substr(a.request_summary, 141, 60), 60)
      into :request
      from V_APPROVAL a
      join APP_USER u on u.user_id = a.maker
     where a.approval_id = :approvalId;
  if sqlcode < 0 or sqlcode = 100;
    return *off;
  endif;
  APPRID = approvalId;
  REQUESTED = request.requestedAt;
  OPERATN = request.operation;
  ORIGIN = request.branchCode;
  MAKER = request.maker;
  MAKERNAME = request.makerName;
  AMOUNT = request.amount;
  CURRENCY = request.currency;
  SUMM1 = request.summary1;
  SUMM2 = request.summary2;
  SUMM3 = request.summary3;
  POLICY = policyText(request.policy);
  return *on;
end-proc;

dcl-proc policyText;
  dcl-pi *n varchar(50);
    policy varchar(16) const;
  end-pi;

  select;
    when policy = 'ALWAYS';
      return 'This operation always needs a second person.';
    when policy = 'OVER_AUTHORITY';
      return 'The amount is above the authority of the maker.';
    when policy = 'TILL_DIFFERENCE';
      return 'The counted cash differs from the till balance.';
    other;
      return policy;
  endsl;
end-proc;

dcl-proc prepareForm;
  dcl-pi *n;
    option char(1) const;
  end-pi;

  clear REASON;
  keys.reasonError = *off;
  keys.deciding = (option <> OPT_DISPLAY);
  keys.rejecting = (option = OPT_REJECT);
  select;
    when option = OPT_APPROVE;
      TITLE = 'Approve request';
      INTRO = 'Press F10 to approve. The operation is then carried out.';
    when option = OPT_REJECT;
      TITLE = 'Reject request';
      INTRO = 'Type a reason, then press F10 to reject.';
    other;
      TITLE = 'Display request';
      INTRO = 'Press Enter to continue.';
  endsl;
end-proc;

// The gate decides who may approve or reject. *on when the decision is recorded.
dcl-proc sendDecision;
  dcl-pi *n ind;
    approvalId like(id_t) const;
    requestKey varchar(64);
  end-pi;

  dcl-ds answer likeds(answer_t);
  dcl-s operation varchar(24);
  dcl-s payload varchar(4000) ccsid(*utf8);

  payload = '{"approvalId":' + nxJsonString(approvalId);
  if keys.rejecting;
    operation = 'REJECT';
    payload += ',"reason":' + nxJsonString(%trim(REASON));
  else;
    operation = 'APPROVE';
  endif;
  payload += '}';
  nxSendCommand(session: operation: requestKey: payload: answer);

  select;
    when answer.status = '';
      // The key stays, so that F10 repeats this request and does not start another one.
      nxSay(PROGRAM: 'NXS0011');
      return *off;
    when answer.status = NX_POSTED and answer.replayed;
      nxSay(PROGRAM: 'NXS0010': answer.reference);
    when answer.status = NX_POSTED;
      nxSay(PROGRAM: 'NXS0002': answer.reference);
    when answer.status = NX_COMPLETED and keys.rejecting;
      nxSay(PROGRAM: 'NXS0013': approvalId);
    when answer.status = NX_COMPLETED;
      nxSay(PROGRAM: 'NXS0012': approvalId);
    other;
      nxSay(PROGRAM: answer.errorCode);
      keys.reasonError = (answer.errorField = 'reason');
      requestKey = '';
      return *off;
  endsl;
  return *on;
end-proc;
