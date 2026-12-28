**free
ctl-opt nomain
        datfmt(*iso)
        decedit('0.')
        reqprexp(*require)
        option(*srcstmt: *nodebugio)
        text('Nexus400 parameters and findings');

/include 'qrpgleref/nxops.rpgleinc'
/include 'qrpgleref/nxrules.rpgleinc'

dcl-c DIGITS           '0123456789';
dcl-c MAX_INTEGER_SIZE 9;
dcl-c MAX_PERCENT      100;

dcl-ds parameter_t qualified template inz;
  name    varchar(64);
  value   varchar(140);
  kind    varchar(10);
  minimum int(10);
  maximum int(10);
end-ds;

exec sql set option commit = *cs, naming = *sql, datfmt = *iso, closqlcsr = *endactgrp;

dcl-proc nxParmUpdate export;
  dcl-pi *n;
    ctx     likeds(ctx_t);
    payload likeds(payload_t) const;
    res     likeds(result_t);
  end-pi;

  dcl-ds parameter likeds(parameter_t);
  dcl-s value varchar(140);
  dcl-s changedAt timestamp;

  value = nxText(payload: 'value');
  if not readParameter(nxRef(payload: 'key'): parameter: res);
    return;
  endif;
  if not isAllowed(parameter: value);
    nxFail(res: NXE_VALIDATION_FAILED: 'value': 'The value is not valid for this parameter.');
    return;
  endif;

  if not nxAuthoriseService(ctx: payload: 'Parameter ' + parameter.name + ' from '
                            + parameter.value + ' to ' + value: res);
    return;
  endif;

  changedAt = nxNow();
  exec sql
    update BANK_PARAMETER
       set parameter_value = :value,
           updated_by = :ctx.userId,
           updated_at = :changedAt
     where parameter_key = :parameter.name;
  if nxSqlOk(sqlstate: sqlcode: 'update parameter': res);
    res.status = NX_COMPLETED;
  endif;
end-proc;

dcl-proc readParameter;
  dcl-pi *n ind;
    name      like(ref_t) const;
    parameter likeds(parameter_t);
    res       likeds(result_t);
  end-pi;

  dcl-ds found likeds(parameter_t) inz(*likeds);

  clear parameter;
  exec sql
    select parameter_key, parameter_value, parameter_type, coalesce(min_value, 0),
           coalesce(max_value, 0)
      into :found.name, :found.value, :found.kind, :found.minimum, :found.maximum
      from BANK_PARAMETER
     where parameter_key = :name;
  if not nxSqlOk(sqlstate: sqlcode: 'read parameter': res);
    return *off;
  endif;
  if sqlcode = 100;
    nxFail(res: NXE_VALIDATION_FAILED: 'key': 'There is no such parameter.');
    return *off;
  endif;
  parameter = found;
  return *on;
end-proc;

dcl-proc isAllowed;
  dcl-pi *n ind;
    parameter likeds(parameter_t) const;
    value     varchar(140) const;
  end-pi;

  dcl-s rate like(fxRate_t);
  dcl-s amount like(money_t);
  dcl-s decimals int(10);

  select;
    when parameter.kind = 'RATE';
      if not nxReadRate(value: rate);
        return *off;
      endif;
      return (rate <= MAX_PERCENT);

    when parameter.kind = 'MONEY_IDR';
      if not nxReadAmount(value: *on: amount: decimals);
        return *off;
      endif;
      return (decimals <= nxPostingScale(NX_IDR));

    when parameter.kind = 'INTEGER';
      if %len(value) > MAX_INTEGER_SIZE or %check(DIGITS: value) > 0;
        return *off;
      endif;
      return (%int(value) >= parameter.minimum and %int(value) <= parameter.maximum);

    other;
      return *off;
  endsl;
end-proc;

dcl-proc nxExcResolve export;
  dcl-pi *n;
    ctx     likeds(ctx_t);
    payload likeds(payload_t) const;
    res     likeds(result_t);
  end-pi;

  dcl-s exceptionId like(ref_t);
  dcl-s note like(text_t);
  dcl-s status varchar(8);
  dcl-s resolvedAt timestamp;

  exceptionId = nxRef(payload: 'exceptionId');
  exec sql
    select status
      into :status
      from EXCEPTION_ITEM
     where exception_id = :exceptionId
      with rs use and keep exclusive locks;
  if not nxSqlOk(sqlstate: sqlcode: 'lock exception': res);
    return;
  endif;
  if sqlcode = 100 or status <> 'OPEN';
    nxFail(res: NXE_EXCEPTION_NOT_OPEN: 'exceptionId');
    return;
  endif;

  if not nxAuthoriseService(ctx: payload: 'Resolution of exception ' + exceptionId: res);
    return;
  endif;

  note = nxText(payload: 'note');
  resolvedAt = nxNow();
  exec sql
    update EXCEPTION_ITEM
       set status = 'RESOLVED',
           resolved_by = :ctx.userId,
           resolved_at = :resolvedAt,
           resolution_note = :note
     where exception_id = :exceptionId;
  if nxSqlOk(sqlstate: sqlcode: 'resolve exception': res);
    res.status = NX_COMPLETED;
  endif;
end-proc;

dcl-proc nxRiskDispose export;
  dcl-pi *n;
    ctx     likeds(ctx_t);
    payload likeds(payload_t) const;
    res     likeds(result_t);
  end-pi;

  dcl-s flagId like(ref_t);
  dcl-s disposition like(ref_t);
  dcl-s note like(text_t);
  dcl-s status varchar(9);
  dcl-s disposedAt timestamp;

  flagId = nxRef(payload: 'flagId');
  exec sql
    select status
      into :status
      from RISK_FLAG
     where flag_id = :flagId
      with rs use and keep exclusive locks;
  if not nxSqlOk(sqlstate: sqlcode: 'lock risk flag': res);
    return;
  endif;
  if sqlcode = 100 or status <> 'OPEN';
    nxFail(res: NXE_RISK_FLAG_NOT_OPEN: 'flagId');
    return;
  endif;

  // CLEARED or ESCALATED, which are also the states of a flag.
  disposition = nxRef(payload: 'disposition');
  if not nxAuthoriseService(ctx: payload: 'Risk flag ' + flagId + ' to ' + disposition: res);
    return;
  endif;

  note = nxText(payload: 'note');
  disposedAt = nxNow();
  exec sql
    update RISK_FLAG
       set status = :disposition,
           disposed_by = :ctx.userId,
           disposed_at = :disposedAt,
           disposition_note = :note
     where flag_id = :flagId;
  if nxSqlOk(sqlstate: sqlcode: 'dispose risk flag': res);
    res.status = NX_COMPLETED;
  endif;
end-proc;
