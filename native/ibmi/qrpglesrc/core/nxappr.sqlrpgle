**free
ctl-opt nomain
        datfmt(*iso)
        decedit('0.')
        reqprexp(*require)
        option(*srcstmt: *nodebugio)
        text('Nexus400 approval of commands');

/include 'qrpgleref/nxcore.rpgleinc'

dcl-s doc sqltype(clob: 131072) ccsid(*utf8);

exec sql set option commit = *cs, naming = *sql, datfmt = *iso, closqlcsr = *endactgrp;

dcl-proc nxAuthorise export;
  dcl-pi *n ind;
    ctx     likeds(ctx_t) const;
    payload likeds(payload_t) const;
    terms   likeds(terms_t) const;
    res     likeds(result_t);
  end-pi;

  dcl-s authority like(money_t);
  dcl-s approvalId like(id_t);
  dcl-s requestedAt timestamp;
  dcl-s withoutAmount int(5);

  if ctx.approving or ctx.approvalPolicy = 'NEVER';
    return *on;
  endif;
  if ctx.approvalPolicy = 'OVER_AUTHORITY';
    if not readAuthority(ctx: terms.currency: authority: res);
      return *off;
    endif;
    if terms.amount <= authority;
      return *on;
    endif;
  endif;

  approvalId = nxNextId('AP': res);
  if approvalId = '';
    return *off;
  endif;
  requestedAt = nxNow();
  if not terms.hasAmount;
    withoutAmount = -1;
  endif;
  doc_len = payload.json.length;
  doc_data = payload.json.data;
  exec sql
    insert into APPROVAL
           (approval_id, operation, channel, origin_branch, maker, policy_reason, amount,
            currency, payload_json, summary_text, request_key, correlation_id, business_date,
            requested_at)
    values (:approvalId, :ctx.operation, :ctx.channel, :terms.originBranch, :ctx.userId,
            :ctx.approvalPolicy, :terms.amount:withoutAmount, :terms.currency:withoutAmount,
            :doc, :terms.summary, :ctx.requestKey, :ctx.correlationId, :ctx.businessDate,
            :requestedAt);
  if nxSqlOk(sqlstate: sqlcode: 'insert approval': res);
    res.status = NX_PENDING;
    res.approvalId = approvalId;
  endif;
  return *off;
end-proc;

// A role without an entry has no authority.
dcl-proc readAuthority;
  dcl-pi *n ind;
    ctx       likeds(ctx_t) const;
    currency  varchar(3) const;
    authority like(money_t);
    res       likeds(result_t);
  end-pi;

  exec sql
    select amount
      into :authority
      from ROLE_AUTHORITY
     where role_code = :ctx.roleCode
       and currency = :currency;
  if sqlcode = 100;
    authority = 0;
  endif;
  return nxSqlOk(sqlstate: sqlcode: 'read authority': res);
end-proc;

dcl-proc nxLoadApproval export;
  dcl-pi *n ind;
    approvalId like(ref_t) const;
    approval   likeds(approval_t);
    res        likeds(result_t);
  end-pi;

  dcl-ds found likeds(approval_t) inz(*likeds);
  dcl-s withoutAmount int(5);
  dcl-s withoutCurrency int(5);

  clear approval;
  exec sql
    select approval_id, operation, channel, origin_branch, maker, status, amount, currency,
           request_key, correlation_id, payload_json
      into :found.approvalId, :found.operation, :found.channel, :found.originBranch,
           :found.maker, :found.status, :found.amount:withoutAmount,
           :found.currency:withoutCurrency, :found.requestKey, :found.correlationId, :doc
      from APPROVAL
     where approval_id = :approvalId
      with rs use and keep exclusive locks;
  if not nxSqlOk(sqlstate: sqlcode: 'lock approval': res);
    return *off;
  endif;
  if sqlcode = 100;
    nxFail(res: NXE_APPROVAL_NOT_FOUND: 'approvalId');
    return *off;
  endif;
  found.hasAmount = (withoutAmount = 0);
  if not found.hasAmount;
    found.amount = 0;
    found.currency = '';
  endif;
  found.payload.length = doc_len;
  found.payload.data = doc_data;
  approval = found;
  return *on;
end-proc;

dcl-proc nxCheckDecision export;
  dcl-pi *n ind;
    ctx           likeds(ctx_t) const;
    approval      likeds(approval_t) const;
    needAuthority ind const;
    res           likeds(result_t);
  end-pi;

  dcl-s listed int(10);
  dcl-s authority like(money_t);

  if approval.status <> 'PENDING';
    nxFail(res: NXE_APPROVAL_NOT_PENDING: 'approvalId');
    return *off;
  endif;
  if approval.maker = ctx.userId;
    nxFail(res: NXE_SELF_APPROVAL_FORBIDDEN: 'approvalId');
    return *off;
  endif;

  exec sql
    select count(*)
      into :listed
      from OPERATION_APPROVER
     where operation = :approval.operation
       and role_code = :ctx.roleCode;
  if not nxSqlOk(sqlstate: sqlcode: 'read approver roles': res);
    return *off;
  endif;
  if listed = 0;
    nxFail(res: NXE_AUTHORITY_INSUFFICIENT: 'approvalId');
    return *off;
  endif;
  if not ctx.bankScope and ctx.branchCode <> approval.originBranch;
    nxFail(res: NXE_BRANCH_SCOPE: 'approvalId');
    return *off;
  endif;

  if needAuthority and approval.hasAmount;
    if not readAuthority(ctx: approval.currency: authority: res);
      return *off;
    endif;
    if approval.amount > authority;
      nxFail(res: NXE_AUTHORITY_INSUFFICIENT: 'approvalId');
      return *off;
    endif;
  endif;
  return *on;
end-proc;

dcl-proc nxStoreDecision export;
  dcl-pi *n ind;
    ctx        likeds(ctx_t) const;
    approvalId like(id_t) const;
    decision   varchar(8) const;
    reason     like(text_t) const;
    reference  like(id_t) const;
    res        likeds(result_t);
  end-pi;

  dcl-s decidedAt timestamp;

  decidedAt = nxNow();
  exec sql
    update APPROVAL
       set status = :decision,
           checker = :ctx.userId,
           decided_at = :decidedAt,
           decision_reason = nullif(:reason, ''),
           reference = nullif(:reference, '')
     where approval_id = :approvalId;
  return nxSqlOk(sqlstate: sqlcode: 'store decision': res);
end-proc;
