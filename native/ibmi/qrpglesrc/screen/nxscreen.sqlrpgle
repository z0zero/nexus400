**free
ctl-opt nomain
        datfmt(*iso)
        decedit('0.')
        reqprexp(*require)
        option(*srcstmt: *nodebugio)
        text('Nexus400 5250 helpers');

/include 'qrpgleref/nxscreen.rpgleinc'
/include 'qrpgleref/nxcore.rpgleinc'
/include 'qrpgleref/nxcmd.rpgleinc'

dcl-ds jobStatus psds qualified;
  jobNumber   char(6)  pos(264);
  currentUser char(10) pos(358);
end-ds;

dcl-ds errorCode_t qualified template inz;
  provided  int(10) inz(8);
  available int(10) inz(0);
end-ds;

dcl-pr sendProgramMessage extpgm('QSYS/QMHSNDPM');
  messageId        char(7) const;
  messageFile      char(20) const;
  messageData      char(200) const options(*varsize);
  dataLength       int(10) const;
  messageType      char(10) const;
  callStackEntry   char(10) const;
  callStackCounter int(10) const;
  messageKey       char(4);
  errorCode        char(8) options(*varsize);
end-pr;

dcl-pr removeProgramMessage extpgm('QSYS/QMHRMVPM');
  callStackEntry   char(10) const;
  callStackCounter int(10) const;
  messageKey       char(4) const;
  toRemove         char(10) const;
  errorCode        char(8) options(*varsize);
end-pr;

dcl-s screenProgram char(21);

dcl-pr callScreen extpgm(screenProgram);
  argument char(20) const options(*nopass);
end-pr;

dcl-s doc sqltype(clob: 131072) ccsid(*utf8);

exec sql set option commit = *cs, naming = *sql, datfmt = *iso, closqlcsr = *endactgrp;

dcl-proc nxOpenSession export;
  dcl-pi *n ind;
    program char(10) const;
    session likeds(session_t);
  end-pi;

  dcl-ds found likeds(session_t) inz(*likeds);

  clear session;
  exec sql
    select u.user_id, u.name, u.branch_code
      into :found.userId, :found.userName, :found.branchCode
      from IBMI_PROFILE p
      join APP_USER u on u.user_id = p.user_id
     where p.profile_name = :jobStatus.currentUser
       and u.status = 'ACTIVE';
  if sqlcode = 100;
    nxSay(program: 'NXS0008');
    return *off;
  endif;
  if sqlcode < 0;
    sayUnreadable(program: sqlcode);
    return *off;
  endif;

  // The batch locks the day while it moves it. The date is only shown, so nobody has to wait.
  exec sql
    select business_date, day_state
      into :found.businessDate, :found.dayState
      from BUSINESS_DAY
     where id = 1
      with ur;
  if not nxRowRead(sqlcode);
    sayUnreadable(program: sqlcode);
    return *off;
  endif;
  session = found;
  return *on;
end-proc;

dcl-proc sayUnreadable;
  dcl-pi *n;
    program char(10) const;
    code    int(10) const;
  end-pi;

  nxLog('The database could not be read, SQL ' + %char(code));
  nxSay(program: 'NXS0025');
end-proc;

dcl-proc nxSayNoRow export;
  dcl-pi *n;
    program char(10) const;
    code    int(10) const;
    symbol  varchar(40) const;
  end-pi;

  if code < 0;
    sayUnreadable(program: code);
  else;
    nxSayError(program: symbol);
  endif;
end-proc;

dcl-proc nxNewRequestKey export;
  dcl-pi *n varchar(64) end-pi;

  return '5250-' + jobStatus.jobNumber + '-' + %char(%timestamp(): *iso0);
end-proc;

dcl-proc nxSendCommand export;
  dcl-pi *n;
    session    likeds(session_t) const;
    operation  varchar(24) const;
    requestKey varchar(64) const;
    payload    varchar(4000) ccsid(*utf8) const;
    answer     likeds(answer_t);
  end-pi;

  dcl-ds request likeds(jsonDoc_t) inz(*likeds);
  dcl-ds envelope likeds(jsonDoc_t) inz(*likeds);
  dcl-s gateOperation varchar(24);
  dcl-s channel varchar(10) inz('5250');
  dcl-s userId varchar(10);
  dcl-s gateKey varchar(200);
  dcl-s correlation varchar(64);
  dcl-s language varchar(2) inz('en');
  dcl-s httpStatus int(10);
  dcl-s nulls int(5) dim(NX_GATE_PARMS);

  clear answer;
  gateOperation = operation;
  userId = session.userId;
  gateKey = requestKey;
  correlation = requestKey;
  request.length = %len(payload);
  request.data = payload;
  nxGateProgram = nxOwnObject('NXCMD');
  monitor;
    nxCommandGate(gateOperation: channel: userId: gateKey: correlation: language: request:
                  envelope: httpStatus: nulls);
  on-error *all;
    return;
  endmon;
  if envelope.length > 0;
    readAnswer(envelope: answer);
  endif;
end-proc;

dcl-proc readAnswer;
  dcl-pi *n;
    envelope likeds(jsonDoc_t) const;
    answer   likeds(answer_t);
  end-pi;

  dcl-ds found likeds(answer_t) inz(*likeds);
  dcl-s replayed varchar(5);

  doc_len = envelope.length;
  doc_data = envelope.data;
  exec sql
    select coalesce(json_value(:doc, 'lax $.status' returning varchar(16)), ''),
           coalesce(json_value(:doc, 'lax $.reference' returning varchar(20)), ''),
           coalesce(json_value(:doc, 'lax $.approvalId' returning varchar(20)), ''),
           coalesce(json_value(:doc, 'lax $.replayed' returning varchar(5)), 'false'),
           coalesce(json_value(:doc, 'lax $.error.code' returning varchar(7)), ''),
           coalesce(json_value(:doc, 'lax $.error.field' returning varchar(64)), '')
      into :found.status, :found.reference, :found.approvalId, :replayed, :found.errorCode,
           :found.errorField
      from SYSIBM.SYSDUMMY1;
  if not nxRowRead(sqlcode);
    return;
  endif;
  found.replayed = (replayed = 'true');
  answer = found;
end-proc;

dcl-proc nxSayAnswer export;
  dcl-pi *n ind;
    program char(10) const;
    answer  likeds(answer_t) const;
  end-pi;

  select;
    when answer.status = '';
      nxSay(program: 'NXS0011');
      return *off;
    when answer.status = NX_POSTED and answer.replayed;
      nxSay(program: 'NXS0010': answer.reference);
    when answer.status = NX_POSTED;
      nxSay(program: 'NXS0002': answer.reference);
    when answer.status = NX_PENDING;
      nxSay(program: 'NXS0003': answer.approvalId);
    when answer.status = NX_COMPLETED;
      return *on;
    other;
      nxSay(program: answer.errorCode);
      return *off;
  endsl;
  return *on;
end-proc;

dcl-proc nxSay export;
  dcl-pi *n;
    program   char(10) const;
    messageId char(7) const;
    data      char(20) const options(*nopass);
  end-pi;

  dcl-ds errorCode likeds(errorCode_t) inz(*likeds);
  dcl-s messageKey char(4);
  dcl-s values char(20);

  if %parms() >= %parmnum(data);
    values = data;
  endif;
  sendProgramMessage(messageId: 'NXMSGF    *LIBL     ': values: %size(values): '*INFO'
                     : program: 0: messageKey: errorCode);
end-proc;

dcl-proc nxSayError export;
  dcl-pi *n;
    program char(10) const;
    symbol  varchar(40) const;
  end-pi;

  dcl-s code char(7);
  dcl-s httpStatus int(10);
  dcl-s text like(note_t);

  nxErrorText(symbol: 'en': code: httpStatus: text);
  nxSay(program: code);
end-proc;

dcl-proc nxClearMessages export;
  dcl-pi *n;
    program char(10) const;
  end-pi;

  dcl-ds errorCode likeds(errorCode_t) inz(*likeds);

  removeProgramMessage(program: 0: '': '*ALL': errorCode);
end-proc;

dcl-proc nxStart export;
  dcl-pi *n;
    program  varchar(10) const;
    argument char(20) const options(*nopass);
  end-pi;

  screenProgram = nxOwnObject(program);
  if %parms() >= %parmnum(argument);
    callScreen(argument);
  else;
    callScreen();
  endif;
end-proc;
