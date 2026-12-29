**free
ctl-opt nomain
        datfmt(*iso)
        decedit('0.')
        reqprexp(*require)
        option(*srcstmt: *nodebugio)
        text('Nexus400 request keys');

/include 'qrpgleref/nxcore.rpgleinc'

dcl-c BUCKETS 997;

dcl-s doc sqltype(clob: 131072) ccsid(*utf8);

exec sql set option commit = *cs, naming = *sql, datfmt = *iso, closqlcsr = *endactgrp;

dcl-proc nxClaimRequest export;
  dcl-pi *n ind;
    ctx     likeds(ctx_t);
    payload likeds(payload_t) const;
    stored  likeds(jsonDoc_t);
    res     likeds(result_t);
  end-pi;

  dcl-ds canonical likeds(jsonDoc_t);
  dcl-s bucket int(10);
  dcl-s scope varchar(60) ccsid(*utf8);
  dcl-s fingerprint char(64);
  dcl-s known char(64);

  if not nxPayloadJson(payload: *on: canonical: res);
    return *off;
  endif;
  scope = ctx.operation + '|' + ctx.userId + '|' + ctx.channel + '|';
  doc_len = canonical.length;
  doc_data = canonical.data;
  exec sql set :fingerprint = lower(hex(hash_sha256(:scope concat :doc)));
  if not nxSqlOk(sqlstate: sqlcode: 'compute fingerprint': res);
    return *off;
  endif;
  ctx.fingerprint = fingerprint;

  // Two jobs cannot lock a key that is in no table yet, so both lock the row of its bucket. The
  // second waits for the end of the first transaction and then finds the stored result.
  bucket = bucketOf(ctx.requestKey);
  exec sql
    select bucket_no
      into :bucket
      from REQUEST_LOCK
     where bucket_no = :bucket
      with rs use and keep exclusive locks;
  if not nxSqlOk(sqlstate: sqlcode: 'lock request key': res);
    return *off;
  endif;
  if sqlcode = 100;
    nxFail(res: NXE_INTERNAL_ERROR: '': 'The request lock table is not loaded.');
    return *off;
  endif;

  exec sql
    select fingerprint, result_json
      into :known, :doc
      from IDEMPOTENCY_RECORD
     where request_key = :ctx.requestKey;
  if not nxSqlOk(sqlstate: sqlcode: 'read request key': res);
    return *off;
  endif;
  if sqlcode = 100;
    return *on;
  endif;
  if known <> fingerprint;
    nxFail(res: NXE_IDEMPOTENCY_KEY_REUSED: 'requestKey');
    return *off;
  endif;
  stored.length = doc_len;
  stored.data = doc_data;
  res.replayed = *on;
  return *on;
end-proc;

dcl-proc bucketOf;
  dcl-pi *n int(10);
    requestKey varchar(64) const;
  end-pi;

  dcl-ds bytes qualified;
    text char(64) pos(1);
    code uns(3) dim(64) pos(1);
  end-ds;
  dcl-s index int(10);
  dcl-s value int(10);

  bytes.text = requestKey;
  for index = 1 to %len(requestKey);
    value = %rem(value * 31 + bytes.code(index): BUCKETS);
  endfor;
  return value;
end-proc;

dcl-proc nxStoreResult export;
  dcl-pi *n ind;
    ctx      likeds(ctx_t) const;
    envelope likeds(jsonDoc_t) const;
    res      likeds(result_t);
  end-pi;

  dcl-s createdAt timestamp;

  createdAt = nxNow();
  doc_len = envelope.length;
  doc_data = envelope.data;
  exec sql
    insert into IDEMPOTENCY_RECORD
           (request_key, user_id, operation, channel, business_date, fingerprint, result_json,
            created_at)
    values (:ctx.requestKey, :ctx.userId, :ctx.operation, :ctx.channel, :ctx.businessDate,
            :ctx.fingerprint, :doc, :createdAt);
  return nxSqlOk(sqlstate: sqlcode: 'store result': res);
end-proc;

dcl-proc nxReplaceResult export;
  dcl-pi *n ind;
    ctx      likeds(ctx_t) const;
    envelope likeds(jsonDoc_t) const;
    res      likeds(result_t);
  end-pi;

  doc_len = envelope.length;
  doc_data = envelope.data;
  exec sql
    update IDEMPOTENCY_RECORD
       set result_json = :doc
     where request_key = :ctx.requestKey;
  return nxSqlOk(sqlstate: sqlcode: 'replace result': res);
end-proc;
