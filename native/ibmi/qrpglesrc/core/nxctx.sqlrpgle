**free
ctl-opt nomain
        datfmt(*iso)
        decedit('0.')
        reqprexp(*require)
        option(*srcstmt: *nodebugio)
        text('Nexus400 command context');

/include 'qrpgleref/nxcore.rpgleinc'

dcl-c DEFAULT_ATTEMPTS 3;
dcl-c DATA_AREA_MISSING 401;

dcl-ds jobStatus psds qualified;
  library char(10) pos(81);
end-ds;

dcl-s faultName varchar(21);
dcl-s faultPoint char(24) dtaara(faultName);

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

dcl-pr executeCommand extpgm('QSYS/QCMDEXC');
  command       char(210) const options(*varsize);
  commandLength packed(15: 5) const;
end-pr;

// Declared by <unistd.h>, exported by service program QP0SSRV1. Below one second only.
dcl-pr suspend int(10) extproc('usleep');
  microseconds uns(10) value;
end-pr;

exec sql set option commit = *cs, naming = *sql, datfmt = *iso, closqlcsr = *endactgrp;

dcl-proc nxOpenContext export;
  dcl-pi *n ind;
    ctx likeds(ctx_t);
    res likeds(result_t);
  end-pi;

  dcl-s allowed int(10);

  // An outcome is audited even when the user is unknown, and the audit columns are mandatory.
  ctx.roleCode = 'UNKNOWN';
  ctx.branchCode = NX_CENTRAL;

  exec sql
    select business_date, day_state
      into :ctx.businessDate, :ctx.dayState
      from BUSINESS_DAY
     where id = 1
      with ur;
  if not nxSqlOk(sqlstate: sqlcode: 'read business day': res);
    return *off;
  endif;
  if sqlcode = 100;
    nxFail(res: NXE_INTERNAL_ERROR: '': 'No business day is set.');
    return *off;
  endif;

  if not nxSetActor(ctx: ctx.userId: res) or not nxSetOperation(ctx: ctx.operation: res);
    return *off;
  endif;

  exec sql
    select count(*)
      into :allowed
      from OPERATION o
      join ROLE_PERMISSION p on p.permission_code = o.permission_code
     where o.code = :ctx.operation
       and p.role_code = :ctx.roleCode;
  if not nxSqlOk(sqlstate: sqlcode: 'read permission': res);
    return *off;
  endif;
  if allowed = 0;
    nxFail(res: NXE_FORBIDDEN);
    return *off;
  endif;
  return *on;
end-proc;

dcl-proc nxHasPermission export;
  dcl-pi *n ind;
    ctx        likeds(ctx_t) const;
    permission varchar(24) const;
    res        likeds(result_t);
  end-pi;

  dcl-s allowed int(10);

  exec sql
    select count(*)
      into :allowed
      from ROLE_PERMISSION
     where role_code = :ctx.roleCode
       and permission_code = :permission;
  return (nxSqlOk(sqlstate: sqlcode: 'read role permission': res) and allowed > 0);
end-proc;

dcl-proc nxCheckChannel export;
  dcl-pi *n ind;
    ctx likeds(ctx_t) const;
    res likeds(result_t);
  end-pi;

  dcl-s listed int(10);

  if ctx.serviceUser;
    exec sql
      select count(*)
        into :listed
        from OPERATION_CHANNEL
       where operation = :ctx.operation
         and channel = :ctx.channel;
    if not nxSqlOk(sqlstate: sqlcode: 'read service channels': res);
      return *off;
    endif;
  elseif ctx.channel = 'TELLER' or ctx.channel = '5250';
    listed = 1;
  endif;
  if listed = 0;
    nxFail(res: NXE_VALIDATION_FAILED: 'channel': 'The channel does not fit the user.');
    return *off;
  endif;
  return *on;
end-proc;

dcl-proc nxSetActor export;
  dcl-pi *n ind;
    ctx    likeds(ctx_t);
    userId varchar(10) const;
    res    likeds(result_t);
  end-pi;

  dcl-s role varchar(20);
  dcl-s branch varchar(3);
  dcl-s scope varchar(6);
  dcl-s service char(1);

  exec sql
    select u.role_code, u.branch_code, r.scope, r.service
      into :role, :branch, :scope, :service
      from APP_USER u
      join APP_ROLE r on r.code = u.role_code
     where u.user_id = :userId
       and u.status = 'ACTIVE';
  if not nxSqlOk(sqlstate: sqlcode: 'read user': res);
    return *off;
  endif;
  if sqlcode = 100;
    nxFail(res: NXE_UNAUTHENTICATED);
    return *off;
  endif;

  ctx.userId = userId;
  ctx.roleCode = role;
  ctx.branchCode = branch;
  ctx.bankScope = (scope = 'BANK');
  ctx.serviceUser = (service = 'Y');
  return *on;
end-proc;

dcl-proc nxSetOperation export;
  dcl-pi *n ind;
    ctx       likeds(ctx_t);
    operation varchar(24) const;
    res       likeds(result_t);
  end-pi;

  dcl-s financial char(1);
  dcl-s policy varchar(16);

  exec sql
    select financial, approval_policy
      into :financial, :policy
      from OPERATION
     where code = :operation;
  if not nxSqlOk(sqlstate: sqlcode: 'read operation': res);
    return *off;
  endif;
  if sqlcode = 100;
    nxFail(res: NXE_VALIDATION_FAILED: 'operation': 'Unknown operation.');
    return *off;
  endif;

  ctx.operation = operation;
  ctx.financial = (financial = 'Y');
  ctx.approvalPolicy = policy;
  return *on;
end-proc;

dcl-proc nxCheckDay export;
  dcl-pi *n ind;
    ctx likeds(ctx_t);
    res likeds(result_t);
  end-pi;

  // Commands that need an open day hold it shared until commit, so a batch step that changes the
  // day waits for them. The others must not hold it, because a batch run changes it itself.
  if ctx.financial;
    exec sql
      select business_date, day_state
        into :ctx.businessDate, :ctx.dayState
        from BUSINESS_DAY
       where id = 1
        with rs;
  else;
    exec sql
      select business_date, day_state
        into :ctx.businessDate, :ctx.dayState
        from BUSINESS_DAY
       where id = 1;
  endif;
  if not nxSqlOk(sqlstate: sqlcode: 'lock business day': res);
    return *off;
  endif;
  if sqlcode = 100;
    nxFail(res: NXE_INTERNAL_ERROR: '': 'No business day is set.');
    return *off;
  endif;
  if ctx.financial and ctx.dayState <> 'OPEN';
    nxFail(res: NXE_BUSINESS_DAY_CLOSED);
    return *off;
  endif;
  return *on;
end-proc;

dcl-proc nxFail export;
  dcl-pi *n;
    res    likeds(result_t);
    symbol like(symbol_t) const;
    field  varchar(64) const options(*nopass);
    detail varchar(200) const options(*nopass);
  end-pi;

  if res.errorSymbol <> '';
    return;
  endif;
  res.errorSymbol = symbol;
  if %parms() >= %parmnum(field);
    res.errorField = field;
  endif;
  if %parms() >= %parmnum(detail);
    res.errorDetail = detail;
  endif;
end-proc;

dcl-proc nxAddDetail export;
  dcl-pi *n;
    res    likeds(result_t);
    member varchar(40) const;
    value  varchar(200) const;
  end-pi;

  if res.detail <> '';
    res.detail += ',';
  endif;
  res.detail += '"' + member + '":"' + value + '"';
end-proc;

dcl-proc nxSqlOk export;
  dcl-pi *n ind;
    state char(5) const;
    code  int(10) const;
    place varchar(40) const;
    res   likeds(result_t);
  end-pi;

  dcl-s cause char(5);

  if code >= 0;
    return *on;
  endif;

  // An error inside a trigger can arrive as -723 with SQLSTATE 09000. The state that tells what
  // happened, such as a lock conflict or the refusal of an unbalanced journal, is then in the
  // second condition.
  cause = state;
  if code = -723;
    exec sql get diagnostics condition 2 :cause = returned_sqlstate;
  endif;

  select;
    // Db2 for i reports a deadlock or lock timeout as -913 and leaves the transaction open.
    // -911 and 40001 belong to other members of the Db2 family.
    when code = -913 or code = -911 or cause = '57033' or cause = '40001';
      res.retry = *on;

    // Another job inserted the same key first. A new attempt sees its committed row.
    when cause = '23505';
      res.retry = *on;

    // Raised by the triggers JRNLADMIT and JRNLCHECK.
    when cause = '75002' or cause = '75003' or cause = '75004';
      nxFail(res: NXE_UNBALANCED_JOURNAL);

    other;
      nxFail(res: NXE_INTERNAL_ERROR);
  endsl;

  nxLog('SQL ' + %char(code) + ' state ' + cause + ' at ' + place);
  return *off;
end-proc;

dcl-proc nxRowRead export;
  dcl-pi *n ind;
    code int(10) const;
  end-pi;

  return (code >= 0 and code <> 100);
end-proc;

dcl-proc nxErrorText export;
  dcl-pi *n;
    symbol     like(symbol_t) const;
    language   varchar(2) const;
    code       char(7);
    httpStatus int(10);
    text       like(note_t);
  end-pi;

  // Uncommitted read never waits for a row: the text of a refusal must not fail on a lock itself.
  exec sql
    select code, http_status, case when :language = 'id' then text_id else text_en end
      into :code, :httpStatus, :text
      from ERROR_MESSAGE
     where symbol = :symbol
      with ur;
  if not nxRowRead(sqlcode);
    nxLog('No text for error ' + symbol + ', SQL ' + %char(sqlcode));
    code = 'NXB9999';
    httpStatus = 500;
    text = symbol;
  endif;
end-proc;

dcl-proc nxNow export;
  dcl-pi *n timestamp end-pi;

  dcl-s now timestamp;

  exec sql set :now = current timestamp - current timezone + 7 hours;
  if sqlcode < 0;
    return %timestamp();
  endif;
  return now;
end-proc;

dcl-proc nxNextId export;
  dcl-pi *n like(id_t);
    prefix char(2) const;
    res    likeds(result_t);
  end-pi;

  dcl-s number int(20);

  select;
    when prefix = 'AP';
      exec sql set :number = next value for APPROVAL_SEQ;
    when prefix = 'HD';
      exec sql set :number = next value for ACCOUNT_HOLD_SEQ;
    when prefix = 'TL';
      exec sql set :number = next value for TILL_SEQ;
    when prefix = 'PO';
      exec sql set :number = next value for PAYMENT_ORDER_SEQ;
    when prefix = 'SU';
      exec sql set :number = next value for SUSPENSE_ITEM_SEQ;
    when prefix = 'BR';
      exec sql set :number = next value for BATCH_RUN_SEQ;
    when prefix = 'RC';
      exec sql set :number = next value for RECON_RUN_SEQ;
    when prefix = 'EX';
      exec sql set :number = next value for EXCEPTION_ITEM_SEQ;
    when prefix = 'RF';
      exec sql set :number = next value for RISK_FLAG_SEQ;
    other;
      nxFail(res: NXE_INTERNAL_ERROR: '': 'Unknown identifier prefix.');
      return '';
  endsl;
  if not nxSqlOk(sqlstate: sqlcode: 'next identifier': res);
    return '';
  endif;
  return prefix + %char(number);
end-proc;

dcl-proc nxNextSeries export;
  dcl-pi *n int(20);
    series varchar(12) const;
    res    likeds(result_t);
  end-pi;

  dcl-s number int(20);

  exec sql
    update NUMBER_SERIES
       set last_number = last_number + 1
     where series = :series;
  if not nxSqlOk(sqlstate: sqlcode: 'advance number series': res);
    return 0;
  endif;
  if sqlcode = 100;
    nxFail(res: NXE_INTERNAL_ERROR: '': 'Unknown number series.');
    return 0;
  endif;

  exec sql
    select last_number
      into :number
      from NUMBER_SERIES
     where series = :series;
  if not nxSqlOk(sqlstate: sqlcode: 'read number series': res);
    return 0;
  endif;
  if sqlcode = 100;
    nxFail(res: NXE_INTERNAL_ERROR: '': 'Unknown number series.');
    return 0;
  endif;
  return number;
end-proc;

dcl-proc nxParameterText export;
  dcl-pi *n varchar(140);
    name varchar(64) const;
    res  likeds(result_t);
  end-pi;

  dcl-s value varchar(140);

  exec sql
    select parameter_value
      into :value
      from BANK_PARAMETER
     where parameter_key = :name;
  if not nxSqlOk(sqlstate: sqlcode: 'read parameter': res);
    return '';
  endif;
  if sqlcode = 100;
    nxFail(res: NXE_INTERNAL_ERROR: '': 'Missing parameter ' + name);
    return '';
  endif;
  return value;
end-proc;

dcl-proc nxParameterNumber export;
  dcl-pi *n packed(25: 6);
    name varchar(64) const;
    res  likeds(result_t);
  end-pi;

  dcl-s value varchar(140);

  value = nxParameterText(name: res);
  if value = '';
    return 0;
  endif;
  monitor;
    return %dec(value: 25: 6);
  on-error *program;
    nxFail(res: NXE_INTERNAL_ERROR: '': 'Parameter is not a number: ' + name);
    return 0;
  endmon;
end-proc;

dcl-proc nxFaultAt export;
  dcl-pi *n ind;
    point varchar(24) const;
  end-pi;

  if not nxIsSandbox();
    return *off;
  endif;
  in(e) faultPoint;
  return (not %error() and %trimr(faultPoint) = point);
end-proc;

// The build decides it, so a job asks once. A posting must not search for a data area that a
// production installation does not have. Another failure, such as a lock, is no answer.
dcl-proc nxIsSandbox export;
  dcl-pi *n ind end-pi;

  dcl-s known ind static;
  dcl-s sandbox ind static;

  if not known;
    faultName = nxOwnObject('NXFAULT');
    in(e) faultPoint;
    sandbox = not %error();
    known = (sandbox or %status() = DATA_AREA_MISSING);
  endif;
  return sandbox;
end-proc;

dcl-proc nxOwnObject export;
  dcl-pi *n varchar(21);
    name varchar(10) const;
  end-pi;

  return %trimr(jobStatus.library) + '/' + name;
end-proc;

dcl-proc nxMaxAttempts export;
  dcl-pi *n int(10) end-pi;

  dcl-ds ignored likeds(result_t) inz(*likeds);
  dcl-s limit int(10);

  limit = %int(nxParameterNumber('retry.maxAttempts': ignored));
  if limit < 1;
    return DEFAULT_ATTEMPTS;
  endif;
  return limit;
end-proc;

dcl-proc nxPause export;
  dcl-pi *n;
    attempt int(10) const;
  end-pi;

  dcl-s delay uns(10);
  dcl-s outcome int(10);

  // The microseconds of the clock spread jobs that failed together.
  delay = %rem(%subdt(%timestamp(): *mseconds): 100000) + %min(attempt: 8) * 50000;
  outcome = suspend(delay);
end-proc;

dcl-proc nxMayRepeat export;
  dcl-pi *n ind;
    attempt int(10);
    res     likeds(result_t);
  end-pi;

  if not res.retry;
    return *off;
  endif;
  nxRollback();
  attempt += 1;
  if attempt >= nxMaxAttempts();
    clear res;
    nxFail(res: NXE_CONCURRENCY_EXHAUSTED);
    return *off;
  endif;
  nxPause(attempt);
  return *on;
end-proc;

dcl-proc nxRunCommand export;
  dcl-pi *n ind;
    command varchar(200) const;
  end-pi;

  dcl-s qualified varchar(210);

  qualified = 'QSYS/' + command;
  callp(e) executeCommand(qualified: %len(qualified));
  return not %error();
end-proc;

dcl-proc nxCommit export;
  dcl-pi *n ind;
    res likeds(result_t);
  end-pi;

  exec sql commit;
  return nxSqlOk(sqlstate: sqlcode: 'commit': res);
end-proc;

dcl-proc nxRollback export;
  exec sql rollback;
  if sqlcode < 0;
    nxLog('Rollback failed with SQL ' + %char(sqlcode));
  endif;
end-proc;

dcl-proc nxLog export;
  dcl-pi *n;
    text varchar(200) const;
  end-pi;

  dcl-s messageKey char(4);
  dcl-ds errorCode qualified;
    provided  int(10) inz(8);
    available int(10) inz(0);
  end-ds;

  sendProgramMessage('CPF9898': 'QCPFMSG   *LIBL     ': text: %len(text): '*DIAG'
                     : '*': 0: messageKey: errorCode);
end-proc;
