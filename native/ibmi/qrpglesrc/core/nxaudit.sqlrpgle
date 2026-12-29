**free
ctl-opt nomain
        datfmt(*iso)
        decedit('0.')
        reqprexp(*require)
        option(*srcstmt: *nodebugio)
        text('Nexus400 audit and exceptions');

/include 'qrpgleref/nxcore.rpgleinc'

exec sql set option commit = *cs, naming = *sql, datfmt = *iso, closqlcsr = *endactgrp;

dcl-proc nxWriteAudit export;
  dcl-pi *n ind;
    ctx likeds(ctx_t) const;
    res likeds(result_t);
  end-pi;

  dcl-s outcome varchar(16);
  dcl-s code char(7);
  dcl-s httpStatus int(10);
  dcl-s text like(note_t);
  dcl-s withoutCode int(5) inz(-1);
  dcl-s replayed char(1) inz('N');
  dcl-s occurredAt timestamp;
  dcl-s elapsed int(20);
  dcl-s lockId int(5);
  dcl-s channel like(ctx.channel);

  // Held until commit. The seal of the day takes the row exclusively, so it waits for every command
  // that has drawn an audit number.
  exec sql
    select id
      into :lockId
      from AUDIT_LOCK
     where id = 1
      with rs;
  if not nxSqlOk(sqlstate: sqlcode: 'lock audit': res);
    return *off;
  endif;
  if sqlcode = 100;
    nxFail(res: NXE_INTERNAL_ERROR: '': 'The audit lock table is not loaded.');
    return *off;
  endif;

  // A refused command can name any channel. The record keeps only known ones.
  exec sql
    select code
      into :channel
      from CHANNEL
     where code = :ctx.channel;
  if not nxSqlOk(sqlstate: sqlcode: 'read channel': res);
    return *off;
  endif;
  if sqlcode = 100;
    channel = 'NONE';
  endif;

  outcome = res.status;
  if res.replayed;
    replayed = 'Y';
  elseif res.errorSymbol <> '';
    nxErrorText(res.errorSymbol: 'en': code: httpStatus: text);
    withoutCode = 0;
  endif;
  occurredAt = nxNow();
  elapsed = %diff(occurredAt: ctx.startedAt: *mseconds);
  elapsed = %div(elapsed: 1000);
  // The wall clock can be set back while a command runs.
  if elapsed < 0;
    elapsed = 0;
  endif;

  exec sql
    insert into AUDIT_LOG
           (occurred_at, business_date, user_id, role_code, branch_code, channel, operation,
            request_key, outcome, replayed, error_code, reference, approval_id,
            correlation_id, payload_digest, execution_ms)
    values (:occurredAt, :ctx.businessDate, :ctx.userId, :ctx.roleCode, :ctx.branchCode,
            :channel, :ctx.operation, nullif(:ctx.requestKey, ''), :outcome,
            :replayed, :code:withoutCode, nullif(:res.reference, ''), nullif(:res.approvalId, ''),
            :ctx.correlationId, nullif(:ctx.payloadDigest, ''), :elapsed);
  return nxSqlOk(sqlstate: sqlcode: 'insert audit record': res);
end-proc;

dcl-proc nxOpenException export;
  dcl-pi *n like(id_t);
    item likeds(exception_t) const;
    res  likeds(result_t);
  end-pi;

  dcl-s exceptionId like(id_t);
  dcl-s openedAt timestamp;
  dcl-s withoutAmount int(5);

  if item.uniqueMarker <> '';
    exec sql
      select exception_id
        into :exceptionId
        from EXCEPTION_ITEM
       where unique_marker = :item.uniqueMarker;
    if not nxSqlOk(sqlstate: sqlcode: 'read exception': res);
      return '';
    endif;
    if nxRowRead(sqlcode);
      return exceptionId;
    endif;
  endif;

  exceptionId = nxNextId('EX': res);
  if exceptionId = '';
    return '';
  endif;
  openedAt = nxNow();
  if item.currency = '';
    withoutAmount = -1;
  endif;
  exec sql
    insert into EXCEPTION_ITEM
           (exception_id, exception_type, business_date, branch_code, amount, currency,
            source_ref, detail, unique_marker, opened_at)
    values (:exceptionId, :item.exceptionType, :item.businessDate,
            nullif(:item.branchCode, ''), :item.amount:withoutAmount,
            :item.currency:withoutAmount, nullif(:item.sourceRef, ''), :item.detail,
            nullif(:item.uniqueMarker, ''), :openedAt);
  if not nxSqlOk(sqlstate: sqlcode: 'insert exception': res);
    return '';
  endif;
  return exceptionId;
end-proc;

dcl-proc nxCloseException export;
  dcl-pi *n ind;
    ctx         likeds(ctx_t) const;
    exceptionId like(id_t) const;
    note        like(text_t) const;
    res         likeds(result_t);
  end-pi;

  dcl-s resolvedAt timestamp;

  resolvedAt = nxNow();
  exec sql
    update EXCEPTION_ITEM
       set status = 'RESOLVED',
           resolved_by = :ctx.userId,
           resolved_at = :resolvedAt,
           resolution_note = nullif(:note, '')
     where exception_id = :exceptionId;
  if not nxSqlOk(sqlstate: sqlcode: 'resolve exception': res);
    return *off;
  endif;
  if sqlcode = 100;
    nxFail(res: NXE_INTERNAL_ERROR: '': 'The exception to resolve is missing.');
    return *off;
  endif;
  return *on;
end-proc;
