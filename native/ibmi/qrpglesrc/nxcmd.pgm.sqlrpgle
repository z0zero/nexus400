**free
ctl-opt main(nxCommandGate)
        datfmt(*iso)
        decedit('0.')
        reqprexp(*require)
        option(*srcstmt: *nodebugio)
        text('Nexus400 command gate');

/include 'qrpgleref/nxcmd.rpgleinc'
/include 'qrpgleref/nxbatch.rpgleinc'

dcl-c KEY_CHARACTERS 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789._:-';
dcl-c KEY_MINIMUM 8;
dcl-c KEY_MAXIMUM 64;
dcl-c DEFAULT_ATTEMPTS 3;
dcl-c OUTPUT_ENVELOPE 8;
dcl-c OUTPUT_STATUS   9;

// The members of the result envelope in contracts/schema/command-result.schema.json. Empty text
// becomes a JSON null.
dcl-ds reply_t qualified template inz;
  status        varchar(16);
  operation     varchar(24);
  requestKey    varchar(64);
  reference     varchar(20);
  approvalId    varchar(20);
  businessDate  varchar(10);
  replayed      varchar(5) inz('false');
  correlationId varchar(64);
  attempts      int(10);
  error         varchar(2000) ccsid(*utf8);
  result        varchar(16500) ccsid(*utf8);
end-ds;

// Declared by <unistd.h>, exported by service program QP0SSRV1. Below one second only.
dcl-pr suspend int(10) extproc('usleep');
  microseconds uns(10) value;
end-pr;

dcl-s doc sqltype(clob: 131072) ccsid(*utf8);

exec sql set option commit = *cs, naming = *sql, datfmt = *iso, closqlcsr = *endactgrp;

// The activation group of this program owns the transaction. A caller's transaction is neither
// seen nor ended here.
dcl-proc nxCommandGate;
  dcl-pi *n;
    operation   varchar(24);
    channel     varchar(10);
    userId      varchar(10);
    requestKey  varchar(200);
    correlation varchar(64);
    language    varchar(2);
    payload     likeds(jsonDoc_t);
    envelope    likeds(jsonDoc_t);
    httpStatus  int(10);
    nulls       int(5) dim(NX_GATE_PARMS);
  end-pi;

  dcl-ds base likeds(ctx_t) inz(*likeds);
  dcl-ds ctx likeds(ctx_t) inz(*likeds);
  dcl-ds request likeds(jsonDoc_t) inz(*likeds);
  dcl-ds res likeds(result_t) inz(*likeds);
  dcl-s submittedKey varchar(200);
  dcl-s attempt int(10);

  // A null parameter has no defined content, so it is read only when its indicator allows it.
  base.startedAt = nxNow();
  if nulls(1) >= 0;
    base.operation = %trim(operation);
  endif;
  if nulls(2) >= 0;
    base.channel = %trim(channel);
  endif;
  if nulls(3) >= 0;
    base.userId = %trim(userId);
  endif;
  if nulls(4) >= 0;
    submittedKey = requestKey;
  endif;
  if isValidKey(submittedKey);
    base.requestKey = submittedKey;
  endif;
  if nulls(5) >= 0;
    base.correlationId = %trim(correlation);
  endif;
  if base.correlationId = '';
    base.correlationId = 'NX-' + %char(%timestamp(): *iso0);
  endif;
  base.language = 'en';
  if nulls(6) >= 0;
    if %trim(language) = 'id';
      base.language = 'id';
    endif;
  endif;
  if nulls(7) >= 0;
    request = payload;
  endif;

  monitor;
    // Work that an earlier call left open would otherwise join this transaction.
    nxRollback();
    dou not res.retry;
      attempt += 1;
      ctx = base;
      ctx.attempt = attempt;
      clear res;
      runAttempt(ctx: request: res: envelope: httpStatus);
      if res.retry;
        nxRollback();
        if attempt >= attemptLimit();
          clear res;
          nxFail(res: NXE_CONCURRENCY_EXHAUSTED);
        else;
          pause(attempt);
        endif;
      endif;
    enddo;
    if res.errorSymbol <> '';
      answerFailure(ctx: res: envelope: httpStatus);
    endif;
  on-error *all;
    nxLog('Unexpected status ' + %char(%status()) + ' in the command gate');
    clear res;
    nxFail(res: NXE_INTERNAL_ERROR);
    answerFailure(ctx: res: envelope: httpStatus);
  endmon;
  nulls(OUTPUT_ENVELOPE) = 0;
  nulls(OUTPUT_STATUS) = 0;
end-proc;

// One attempt in one transaction. It leaves an error or a retry request in res and the
// transaction open, or it commits and fills the envelope.
dcl-proc runAttempt;
  dcl-pi *n;
    ctx        likeds(ctx_t);
    request    likeds(jsonDoc_t) const;
    res        likeds(result_t);
    envelope   likeds(jsonDoc_t);
    httpStatus int(10);
  end-pi;

  dcl-ds payload likeds(payload_t);
  dcl-ds stored likeds(jsonDoc_t);

  if not nxOpenContext(ctx: res);
    return;
  endif;
  if ctx.requestKey = '';
    nxFail(res: NXE_IDEMPOTENCY_KEY_REQUIRED: 'requestKey');
    return;
  endif;
  if not isChannelAllowed(ctx);
    nxFail(res: NXE_VALIDATION_FAILED: 'channel': 'The channel does not fit the user.');
    return;
  endif;
  if not nxParsePayload(ctx.operation: request: payload: res)
     or not nxClaimRequest(ctx: payload: stored: res);
    return;
  endif;
  if res.replayed;
    answerReplay(ctx: stored: res: envelope: httpStatus);
    return;
  endif;

  if not nxCheckDay(ctx: res);
    return;
  endif;
  if ctx.operation = 'BATCH_RUN';
    nxBatchRun(ctx: payload: res);
  else;
    nxDispatch(ctx: payload: res);
  endif;
  if res.errorSymbol <> '' or res.retry;
    return;
  endif;

  if not buildEnvelope(successReply(ctx: res): envelope: res)
     or not nxStoreResult(ctx: envelope: res)
     or not nxWriteAudit(ctx: res);
    return;
  endif;
  if nxFaultAt('BEFORE_COMMIT');
    nxFail(res: NXE_FAULT_INJECTED);
    return;
  endif;
  if not nxCommit(res);
    return;
  endif;
  httpStatus = 200;
  if res.status = NX_PENDING;
    httpStatus = 202;
  endif;
  if res.followUp and not nxFaultAt('AFTER_OUTGOING_COMMIT');
    followUp(ctx: res: envelope);
  endif;
end-proc;

// The command is committed. When the second transaction fails, the first answer stays valid.
dcl-proc followUp;
  dcl-pi *n;
    ctx      likeds(ctx_t);
    first    likeds(result_t) const;
    envelope likeds(jsonDoc_t);
  end-pi;

  dcl-ds res likeds(result_t);
  dcl-ds updated likeds(jsonDoc_t);

  res = first;
  nxFollowUp(ctx: res);
  if res.errorSymbol = '' and not res.retry;
    if buildEnvelope(successReply(ctx: res): updated: res)
       and nxReplaceResult(ctx: updated: res)
       and nxCommit(res);
      envelope = updated;
      return;
    endif;
  endif;
  nxRollback();
  nxLog('Follow-up of ' + res.reference + ' was rolled back');
end-proc;

dcl-proc isValidKey;
  dcl-pi *n ind;
    requestKey varchar(200) const;
  end-pi;

  return (%len(requestKey) >= KEY_MINIMUM and %len(requestKey) <= KEY_MAXIMUM
          and %check(KEY_CHARACTERS: requestKey) = 0);
end-proc;

dcl-proc isChannelAllowed;
  dcl-pi *n ind;
    ctx likeds(ctx_t) const;
  end-pi;

  if ctx.serviceUser;
    return (ctx.channel = 'WEB' or ctx.channel = 'MOBILE' or ctx.channel = 'ATM'
            or ctx.channel = 'RAIL');
  endif;
  return (ctx.channel = 'TELLER' or ctx.channel = '5250');
end-proc;

dcl-proc attemptLimit;
  dcl-pi *n int(10) end-pi;

  dcl-ds ignored likeds(result_t) inz(*likeds);
  dcl-s limit int(10);

  limit = %int(nxParameterNumber('retry.maxAttempts': ignored));
  if limit < 1;
    return DEFAULT_ATTEMPTS;
  endif;
  return limit;
end-proc;

// The microseconds of the clock spread jobs that failed together.
dcl-proc pause;
  dcl-pi *n;
    attempt int(10) const;
  end-pi;

  dcl-s delay uns(10);
  dcl-s outcome int(10);

  delay = %rem(%subdt(%timestamp(): *mseconds): 100000) + %min(attempt: 8) * 50000;
  outcome = suspend(delay);
end-proc;

dcl-proc successReply;
  dcl-pi *n likeds(reply_t);
    ctx likeds(ctx_t) const;
    res likeds(result_t) const;
  end-pi;

  dcl-ds reply likeds(reply_t) inz(*likeds);

  reply = commonReply(ctx);
  reply.status = res.status;
  reply.reference = res.reference;
  reply.approvalId = res.approvalId;
  if res.detail <> '' or res.riskFlags <> '';
    reply.result = '{' + res.detail;
    if res.riskFlags <> '';
      if res.detail <> '';
        reply.result += ',';
      endif;
      reply.result += '"riskFlags":[' + res.riskFlags + ']';
    endif;
    reply.result += '}';
  endif;
  return reply;
end-proc;

dcl-proc commonReply;
  dcl-pi *n likeds(reply_t);
    ctx likeds(ctx_t) const;
  end-pi;

  dcl-ds reply likeds(reply_t) inz(*likeds);

  reply.operation = ctx.operation;
  reply.requestKey = ctx.requestKey;
  reply.correlationId = ctx.correlationId;
  reply.attempts = ctx.attempt;
  // The date is unknown when the business day could not be read.
  if ctx.businessDate <> *loval;
    reply.businessDate = %char(ctx.businessDate: *iso);
  endif;
  return reply;
end-proc;

dcl-proc buildEnvelope;
  dcl-pi *n ind;
    reply    likeds(reply_t) const;
    envelope likeds(jsonDoc_t);
    res      likeds(result_t);
  end-pi;

  exec sql
    select json_object(
             key 'status'        value :reply.status,
             key 'operation'     value :reply.operation,
             key 'requestKey'    value nullif(:reply.requestKey, ''),
             key 'reference'     value nullif(:reply.reference, ''),
             key 'approvalId'    value nullif(:reply.approvalId, ''),
             key 'businessDate'  value nullif(:reply.businessDate, ''),
             key 'executionMode' value 'NATIVE',
             key 'replayed'      value :reply.replayed format json,
             key 'correlationId' value :reply.correlationId,
             key 'attempts'      value :reply.attempts,
             key 'error'         value nullif(:reply.error, '') format json,
             key 'result'        value nullif(:reply.result, '') format json
             null on null returning clob(131072) ccsid 1208 format json)
      into :doc
      from SYSIBM.SYSDUMMY1;
  if not nxSqlOk(sqlstate: sqlcode: 'build envelope': res);
    return *off;
  endif;
  envelope.length = doc_len;
  envelope.data = doc_data;
  return *on;
end-proc;

// Repeats the stored answer with replayed set. The audit record of the replay is the only change.
dcl-proc answerReplay;
  dcl-pi *n;
    ctx        likeds(ctx_t) const;
    stored     likeds(jsonDoc_t) const;
    res        likeds(result_t);
    envelope   likeds(jsonDoc_t);
    httpStatus int(10);
  end-pi;

  dcl-ds reply likeds(reply_t) inz(*likeds);

  doc_len = stored.length;
  doc_data = stored.data;
  exec sql
    select coalesce(json_value(:doc, 'lax $.status' returning varchar(16)), ''),
           coalesce(json_value(:doc, 'lax $.operation' returning varchar(24)), ''),
           coalesce(json_value(:doc, 'lax $.requestKey' returning varchar(64)), ''),
           coalesce(json_value(:doc, 'lax $.reference' returning varchar(20)), ''),
           coalesce(json_value(:doc, 'lax $.approvalId' returning varchar(20)), ''),
           coalesce(json_value(:doc, 'lax $.businessDate' returning varchar(10)), ''),
           coalesce(json_value(:doc, 'lax $.correlationId' returning varchar(64)), ''),
           coalesce(json_value(:doc, 'lax $.attempts' returning integer), 1),
           coalesce(json_query(:doc, 'lax $.result' returning varchar(16500) ccsid 1208
                               null on empty error on error), '')
      into :reply.status, :reply.operation, :reply.requestKey, :reply.reference,
           :reply.approvalId, :reply.businessDate, :reply.correlationId, :reply.attempts,
           :reply.result
      from SYSIBM.SYSDUMMY1;
  if not nxSqlOk(sqlstate: sqlcode: 'read stored result': res);
    return;
  endif;
  if reply.result = 'null';
    reply.result = '';
  endif;
  reply.replayed = 'true';

  res.status = reply.status;
  res.reference = reply.reference;
  res.approvalId = reply.approvalId;
  if buildEnvelope(reply: envelope: res)
     and nxWriteAudit(ctx: res)
     and nxCommit(res);
    httpStatus = 200;
    if reply.status = NX_PENDING;
      httpStatus = 202;
    endif;
  endif;
end-proc;

// Rolls the command back and then audits the refusal in a transaction of its own.
dcl-proc answerFailure;
  dcl-pi *n;
    ctx        likeds(ctx_t) const;
    failure    likeds(result_t) const;
    envelope   likeds(jsonDoc_t);
    httpStatus int(10);
  end-pi;

  dcl-ds reply likeds(reply_t) inz(*likeds);
  dcl-ds audited likeds(result_t) inz(*likeds);
  dcl-s code char(7);
  dcl-s text like(note_t);

  nxRollback();
  nxErrorText(failure.errorSymbol: ctx.language: code: httpStatus: text);
  reply = commonReply(ctx);
  reply.status = NX_REJECTED;
  if httpStatus >= 500;
    reply.status = NX_FAILED;
  endif;

  exec sql
    select json_object(
             key 'code'    value :code,
             key 'symbol'  value :failure.errorSymbol,
             key 'message' value :text,
             key 'field'   value nullif(:failure.errorField, ''),
             key 'detail'  value nullif(:failure.errorDetail, '')
             null on null returning varchar(2000) ccsid 1208 format json)
      into :reply.error
      from SYSIBM.SYSDUMMY1;
  if sqlcode < 0;
    reply.error = '{"code":"' + code + '","symbol":"' + failure.errorSymbol
                + '","message":"","field":null,"detail":null}';
  endif;

  audited.status = reply.status;
  audited.errorSymbol = failure.errorSymbol;
  if not nxWriteAudit(ctx: audited) or not nxCommit(audited);
    nxRollback();
    nxLog('The audit record of ' + ctx.correlationId + ' could not be written');
  endif;

  clear audited;
  if not buildEnvelope(reply: envelope: audited);
    // Without the database the caller still gets a well-formed answer.
    envelope.data = '{"status":"FAILED","operation":"","requestKey":null,"businessDate":null,'
                  + '"executionMode":"NATIVE","replayed":false,"correlationId":"","error":'
                  + '{"code":"NXB9999","symbol":"INTERNAL_ERROR","message":"Internal error."}}';
    envelope.length = %len(%trimr(envelope.data));
    httpStatus = 500;
  endif;
  nxRollback();
end-proc;
