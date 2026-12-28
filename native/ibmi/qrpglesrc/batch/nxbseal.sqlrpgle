**free
ctl-opt nomain
        datfmt(*iso)
        decedit('0.')
        reqprexp(*require)
        option(*srcstmt: *nodebugio)
        text('Nexus400 audit seal');

/include 'qrpgleref/nxbchint.rpgleinc'

dcl-c HEX_DIGITS '0123456789abcdef';
dcl-c SHA_256 3;
dcl-c ANY_PROVIDER '0';
dcl-c CONTINUE_HASH '0';
dcl-c FINISH_HASH '1';

// Format ALGD0100 of the cryptographic services APIs: a hash that goes on over several calls.
dcl-ds hashState_t qualified template inz;
  token     char(8);
  operation char(1);
end-ds;

// Zero bytes provided: an API error arrives as an escape message, which ends the step.
dcl-ds apiError_t qualified template inz;
  provided  int(10);
  available int(10);
end-ds;

// A hexadecimal literal would be converted from the CCSID of the job, a number is not.
dcl-ds lineFeed qualified;
  code uns(3) inz(10);
  text char(1) ccsid(*utf8) pos(1);
end-ds;

dcl-ds hash_t qualified template inz;
  value char(32);
  byte  uns(3) dim(32) pos(1);
end-ds;

// V_AUDIT is the published form of a record. An empty text stands for a null column.
dcl-ds record_t qualified template inz;
  auditNo       int(20);
  occurredAt    varchar(26);
  businessDate  date(*iso);
  userId        varchar(10);
  roleCode      varchar(20);
  branchCode    varchar(3);
  channel       varchar(10);
  operation     varchar(24);
  requestKey    varchar(64);
  outcome       varchar(16);
  replayed      varchar(1);
  errorCode     varchar(7);
  reference     varchar(20);
  approvalId    varchar(20);
  correlationId varchar(64);
  payloadDigest varchar(64);
  executionMs   int(10);
end-ds;

dcl-ds seal_t qualified template inz;
  recordCount    int(20);
  firstNo        int(20);
  lastNo         int(20);
  digest         varchar(64);
  previousDigest varchar(64);
end-ds;

dcl-pr createContext extpgm('QSYS/QC3CRTAX');
  algorithm int(10) const;
  format    char(8) const;
  token     char(8);
  apiError  likeds(apiError_t);
end-pr;

dcl-pr calculateHash extpgm('QSYS/QC3CALHA');
  text            char(4000) ccsid(*utf8) const options(*varsize);
  textLength      int(10) const;
  textFormat      char(8) const;
  algorithm       likeds(hashState_t) const;
  algorithmFormat char(8) const;
  provider        char(1) const;
  device          char(10) const;
  hash            char(32);
  apiError        likeds(apiError_t);
end-pr;

dcl-pr destroyContext extpgm('QSYS/QC3DESAX');
  token    char(8) const;
  apiError likeds(apiError_t);
end-pr;

exec sql set option commit = *cs, naming = *sql, datfmt = *iso, closqlcsr = *endactgrp;

// Two transactions, because every command needs the audit lock, also a refused one, and the
// records of a busy day take long to hash. The first transaction holds the lock and only notes the
// highest number: a command keeps the lock shared until its commit, so no lower number can appear
// later. The second one hashes the records up to there without the lock.
dcl-proc nxAuditSeal export;
  dcl-pi *n ind;
    run   likeds(run_t) const;
    tally likeds(tally_t);
    res   likeds(result_t);
  end-pi;

  dcl-s sealedUpTo int(20);

  exec sql
    select coalesce(max(last_audit_no), 0)
      into :sealedUpTo
      from AUDIT_SEAL;
  if not nxSqlOk(sqlstate: sqlcode: 'read sealed records': res);
    return *off;
  endif;
  if tally.resumeAt = 0;
    if not findLastRecord(tally.resumeAt: res);
      return *off;
    endif;
    tally.more = (tally.resumeAt > sealedUpTo);
    if tally.more;
      return *on;
    endif;
  endif;
  return sealRecords(run: sealedUpTo: tally.resumeAt: tally.items: res);
end-proc;

dcl-proc findLastRecord;
  dcl-pi *n ind;
    auditNo int(20);
    res     likeds(result_t);
  end-pi;

  dcl-s lockId int(5);

  exec sql
    select id
      into :lockId
      from AUDIT_LOCK
     where id = 1
      with rs use and keep exclusive locks;
  if not nxSqlOk(sqlstate: sqlcode: 'lock audit': res);
    return *off;
  endif;
  if sqlcode = 100;
    nxFail(res: NXE_INTERNAL_ERROR: '': 'The audit lock row is missing.');
    return *off;
  endif;
  exec sql
    select coalesce(max(audit_no), 0)
      into :auditNo
      from AUDIT_LOG;
  return nxSqlOk(sqlstate: sqlcode: 'read last audit record': res);
end-proc;

dcl-proc sealRecords;
  dcl-pi *n ind;
    run        likeds(run_t) const;
    sealedUpTo int(20) const;
    lastRecord int(20) const;
    sealed     int(10);
    res        likeds(result_t);
  end-pi;

  dcl-ds seal likeds(seal_t) inz(*likeds);
  dcl-s sealedAt timestamp;
  dcl-s withoutRecords int(5);
  dcl-s firstSeal int(5);

  // The latest seal gives the chain. It has no numbers when its day had no records.
  exec sql
    select digest
      into :seal.previousDigest
      from AUDIT_SEAL
     order by business_date desc
     fetch first 1 row only;
  if not nxSqlOk(sqlstate: sqlcode: 'read previous seal': res);
    return *off;
  endif;
  if sqlcode = 100;
    firstSeal = -1;
  endif;
  if not digestRecords(sealedUpTo: lastRecord: seal: res);
    return *off;
  endif;

  sealedAt = nxNow();
  if seal.recordCount = 0;
    withoutRecords = -1;
  endif;
  exec sql
    insert into AUDIT_SEAL
           (business_date, record_count, first_audit_no, last_audit_no, digest, previous_digest,
            sealed_at)
    values (:run.businessDate, :seal.recordCount, :seal.firstNo:withoutRecords,
            :seal.lastNo:withoutRecords, :seal.digest, :seal.previousDigest:firstSeal,
            :sealedAt);
  if not nxSqlOk(sqlstate: sqlcode: 'insert seal': res);
    return *off;
  endif;
  sealed = seal.recordCount;
  return *on;
end-proc;

// Hashes the text of SPEC section 8 piece by piece, because the records of a busy day do not fit
// into one variable. The last piece is kept back until it is known to be the last.
dcl-proc digestRecords;
  dcl-pi *n ind;
    sealedUpTo int(20) const;
    lastRecord int(20) const;
    seal       likeds(seal_t);
    res        likeds(result_t);
  end-pi;

  dcl-ds record likeds(record_t) inz(*likeds);
  dcl-ds state likeds(hashState_t) inz(*likeds);
  dcl-ds failure likeds(apiError_t) inz(*likeds);
  dcl-ds hash likeds(hash_t) inz(*likeds);
  dcl-s piece varchar(4000) ccsid(*utf8);
  dcl-s separator varchar(1) ccsid(*utf8);

  exec sql declare auditCursor cursor for
    select audit_no,
           cast(replace(varchar_format(occurred_at, 'YYYY-MM-DD HH24:MI:SS.NNNNNN'), ' ', 'T')
                as varchar(26)),
           business_date, user_id, role_code, branch_code, channel, operation,
           coalesce(request_key, ''), outcome, replayed, coalesce(error_code, ''),
           coalesce(reference, ''), coalesce(approval_id, ''), correlation_id,
           coalesce(payload_digest, ''), execution_ms
      from V_AUDIT
     where audit_no > :sealedUpTo
       and audit_no <= :lastRecord
     order by audit_no
     for read only;
  exec sql open auditCursor;
  if not nxSqlOk(sqlstate: sqlcode: 'open audit records': res);
    return *off;
  endif;

  createContext(SHA_256: 'ALGD0500': state.token: failure);
  state.operation = CONTINUE_HASH;
  piece = seal.previousDigest + lineFeed.text;
  dow *on;
    exec sql fetch next from auditCursor into :record;
    if not nxRowRead(sqlcode);
      leave;
    endif;
    addToHash(piece: state: hash);
    piece = separator + jsonLine(record);
    separator = lineFeed.text;
    seal.recordCount += 1;
    if seal.recordCount = 1;
      seal.firstNo = record.auditNo;
    endif;
    seal.lastNo = record.auditNo;
  enddo;
  if not nxSqlOk(sqlstate: sqlcode: 'fetch audit records': res);
    return *off;
  endif;
  exec sql close auditCursor;
  state.operation = FINISH_HASH;
  addToHash(piece: state: hash);
  seal.digest = hexDigits(hash);
  return *on;

on-exit;
  // A token that does not exist costs a penalty wait.
  if state.token <> '';
    callp(e) destroyContext(state.token: failure);
  endif;
end-proc;

// hash is set only by the call that finishes the operation.
dcl-proc addToHash;
  dcl-pi *n;
    piece varchar(4000) ccsid(*utf8) const;
    state likeds(hashState_t) const;
    hash  likeds(hash_t);
  end-pi;

  dcl-ds failure likeds(apiError_t) inz(*likeds);

  calculateHash(piece: %len(piece): 'DATA0100': state: 'ALGD0100': ANY_PROVIDER: '': hash.value
                : failure);
end-proc;

dcl-proc hexDigits;
  dcl-pi *n varchar(64);
    hash likeds(hash_t) const;
  end-pi;

  dcl-s digits varchar(64);
  dcl-s index int(10);

  for index = 1 to %elem(hash.byte);
    digits += %subst(HEX_DIGITS: %div(hash.byte(index): 16) + 1: 1)
            + %subst(HEX_DIGITS: %rem(hash.byte(index): 16) + 1: 1);
  endfor;
  return digits;
end-proc;

// Compact JSON with the column names in alphabetical order and without null columns.
dcl-proc jsonLine;
  dcl-pi *n varchar(3900) ccsid(*utf8);
    record likeds(record_t) const;
  end-pi;

  dcl-s line varchar(3900) ccsid(*utf8);

  line = '{' + optional('approval_id': record.approvalId)
       + '"audit_no":' + %char(record.auditNo)
       + ',"branch_code":' + nxJsonString(record.branchCode)
       + ',"business_date":' + nxJsonString(%char(record.businessDate: *iso))
       + ',"channel":' + nxJsonString(record.channel)
       + ',"correlation_id":' + nxJsonString(record.correlationId) + ',';
  line += optional('error_code': record.errorCode)
       + '"execution_ms":' + %char(record.executionMs)
       + ',"occurred_at":' + nxJsonString(record.occurredAt)
       + ',"operation":' + nxJsonString(record.operation)
       + ',"outcome":' + nxJsonString(record.outcome) + ',';
  line += optional('payload_digest': record.payloadDigest)
       + optional('reference': record.reference)
       + '"replayed":' + nxJsonString(record.replayed) + ',';
  line += optional('request_key': record.requestKey)
       + '"role_code":' + nxJsonString(record.roleCode)
       + ',"user_id":' + nxJsonString(record.userId) + '}';
  return line;
end-proc;

// A member with a comma behind it. The last member of a record is mandatory, so the comma fits.
dcl-proc optional;
  dcl-pi *n varchar(1300) ccsid(*utf8);
    name  varchar(20) const;
    value varchar(64) const;
  end-pi;

  if value = '';
    return '';
  endif;
  return '"' + name + '":' + nxJsonString(value) + ',';
end-proc;
