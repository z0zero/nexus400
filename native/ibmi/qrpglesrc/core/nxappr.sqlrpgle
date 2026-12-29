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

  dcl-ds request likeds(jsonDoc_t);
  dcl-s covered ind;
  dcl-s approvalId like(id_t);
  dcl-s requestedAt timestamp;
  dcl-s withoutAmount int(5);

  if ctx.approving;
    if not coversAmount(ctx.checkerRole: terms.hasAmount: terms.amount: terms.currency: covered
                        : res);
      return *off;
    endif;
    if not covered;
      nxFail(res: NXE_AUTHORITY_INSUFFICIENT: 'approvalId');
    endif;
    return covered;
  endif;

  select;
    when ctx.approvalPolicy = 'NEVER';
      return *on;
    when ctx.approvalPolicy = 'OVER_AUTHORITY';
      if not coversAmount(ctx.roleCode: terms.hasAmount: terms.amount: terms.currency: covered
                          : res);
        return *off;
      endif;
    when ctx.approvalPolicy = 'TILL_DIFFERENCE';
      covered = not terms.unusual;
    other;
      // ALWAYS, and any policy that this program does not know.
      covered = *off;
  endsl;
  if covered;
    return *on;
  endif;

  if not nxPayloadJson(payload: *off: request: res);
    return *off;
  endif;
  approvalId = nxNextId('AP': res);
  if approvalId = '';
    return *off;
  endif;
  requestedAt = nxNow();
  if not terms.hasAmount;
    withoutAmount = -1;
  endif;
  doc_len = request.length;
  doc_data = request.data;
  exec sql
    insert into APPROVAL
           (approval_id, operation, channel, origin_branch, maker, policy_reason, amount,
            currency, payload_json, summary_text, request_key, correlation_id, till_id,
            business_date, requested_at)
    values (:approvalId, :ctx.operation, :ctx.channel, :terms.originBranch, :ctx.userId,
            :ctx.approvalPolicy, :terms.amount:withoutAmount, :terms.currency:withoutAmount,
            :doc, :terms.summary, :ctx.requestKey, :ctx.correlationId,
            nullif(:terms.tillId, ''), :ctx.businessDate, :requestedAt);
  if nxSqlOk(sqlstate: sqlcode: 'insert approval': res);
    res.status = NX_PENDING;
    res.approvalId = approvalId;
  endif;
  return *off;
end-proc;

dcl-proc nxAuthoriseService export;
  dcl-pi *n ind;
    ctx     likeds(ctx_t) const;
    payload likeds(payload_t) const;
    summary varchar(200) const;
    res     likeds(result_t);
  end-pi;

  dcl-ds terms likeds(terms_t) inz(*likeds);

  terms.originBranch = nxOriginBranch(ctx: '');
  terms.summary = summary;
  return nxAuthorise(ctx: payload: terms: res);
end-proc;

// A role without an entry has no authority. A command without an amount needs none.
dcl-proc coversAmount;
  dcl-pi *n ind;
    roleCode  varchar(20) const;
    hasAmount ind const;
    amount    like(money_t) const;
    currency  varchar(3) const;
    covered   ind;
    res       likeds(result_t);
  end-pi;

  dcl-s authority like(money_t);

  covered = *on;
  if not hasAmount;
    return *on;
  endif;
  exec sql
    select amount
      into :authority
      from ROLE_AUTHORITY
     where role_code = :roleCode
       and currency = :currency;
  if not nxSqlOk(sqlstate: sqlcode: 'read authority': res);
    return *off;
  endif;
  if sqlcode = 100;
    authority = 0;
  endif;
  covered = (amount <= authority);
  return *on;
end-proc;

dcl-proc nxLoadApproval export;
  dcl-pi *n ind;
    approvalId like(ref_t) const;
    forEffect  ind const;
    approval   likeds(approval_t);
    res        likeds(result_t);
  end-pi;

  dcl-ds found likeds(approval_t) inz(*likeds);
  dcl-s financial char(1);
  dcl-s dayState varchar(7);
  dcl-s withoutAmount int(5);
  dcl-s withoutCurrency int(5);

  clear approval;
  if forEffect;
    // The operation of a request never changes, so it can be read before the row is locked.
    exec sql
      select o.financial
        into :financial
        from APPROVAL a
        join OPERATION o on o.code = a.operation
       where a.approval_id = :approvalId;
    if not nxSqlOk(sqlstate: sqlcode: 'read approval': res);
      return *off;
    endif;
    if nxRowRead(sqlcode) and financial = 'Y';
      exec sql
        select day_state
          into :dayState
          from BUSINESS_DAY
         where id = 1
          with rs;
      if not nxSqlOk(sqlstate: sqlcode: 'lock day for approval': res);
        return *off;
      endif;
      if sqlcode = 100;
        nxFail(res: NXE_INTERNAL_ERROR: '': 'No business day is set.');
        return *off;
      endif;
    endif;
  endif;

  exec sql
    select approval_id, operation, channel, origin_branch, maker, status, amount, currency,
           request_key, correlation_id, coalesce(till_id, ''), payload_json
      into :found.approvalId, :found.operation, :found.channel, :found.originBranch,
           :found.maker, :found.status, :found.amount:withoutAmount,
           :found.currency:withoutCurrency, :found.requestKey, :found.correlationId,
           :found.tillId, :doc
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

  dcl-s involved int(10);
  dcl-s listed int(10);
  dcl-s manual int(10);
  dcl-s covered ind;

  if approval.status <> 'PENDING';
    nxFail(res: NXE_APPROVAL_NOT_PENDING: 'approvalId');
    return *off;
  endif;
  exec sql
    select count(*)
      into :involved
      from APPROVAL a
     where a.approval_id = :approval.approvalId
       and (a.maker = :ctx.userId
            or (a.operation = 'TILL_CLOSE'
                and exists (select 1
                              from TILL t
                             where t.till_id = a.till_id
                               and t.user_id = :ctx.userId))
            or (a.operation = 'ORDER_RESOLVE'
                and exists (select 1
                              from PAYMENT_ORDER o
                              join JOURNAL j on j.journal_no = o.journal_no
                             where o.order_id = json_value(a.payload_json, 'lax $.orderId'
                                                           returning varchar(64))
                               and j.maker = :ctx.userId)));
  if not nxSqlOk(sqlstate: sqlcode: 'read involved users': res);
    return *off;
  endif;
  if involved > 0;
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
  // The list names every role that may decide on some reversal. FINANCE decides on manual
  // journals only, and nobody else does.
  if listed > 0 and approval.operation = 'REVERSAL';
    exec sql
      select count(*)
        into :manual
        from APPROVAL a
        join JOURNAL j on j.reference = json_value(a.payload_json, 'lax $.reference'
                                                   returning varchar(64))
       where a.approval_id = :approval.approvalId
         and j.txn_code = 'GLJ';
    if not nxSqlOk(sqlstate: sqlcode: 'read journal to reverse': res);
      return *off;
    endif;
    if (manual > 0) <> (ctx.roleCode = 'FINANCE');
      listed = 0;
    endif;
  endif;
  if listed = 0;
    nxFail(res: NXE_AUTHORITY_INSUFFICIENT: 'approvalId');
    return *off;
  endif;
  if not ctx.bankScope and ctx.branchCode <> approval.originBranch;
    nxFail(res: NXE_BRANCH_SCOPE: 'approvalId');
    return *off;
  endif;

  if needAuthority;
    if not coversAmount(ctx.roleCode: approval.hasAmount: approval.amount: approval.currency
                        : covered: res);
      return *off;
    endif;
    if not covered;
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
    decidedAt  timestamp const;
    reason     like(text_t) const;
    reference  like(id_t) const;
    res        likeds(result_t);
  end-pi;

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

dcl-proc nxExpireApproval export;
  dcl-pi *n ind;
    approvalId like(id_t) const;
    expired    ind;
    res        likeds(result_t);
  end-pi;

  dcl-s status varchar(8);
  dcl-s decidedAt timestamp;

  expired = *off;
  exec sql
    select status
      into :status
      from APPROVAL
     where approval_id = :approvalId
      with rs use and keep exclusive locks;
  if not nxSqlOk(sqlstate: sqlcode: 'lock approval to expire': res);
    return *off;
  endif;
  if sqlcode = 100 or status <> 'PENDING';
    return *on;
  endif;

  decidedAt = nxNow();
  exec sql
    update APPROVAL
       set status = 'EXPIRED',
           decided_at = :decidedAt
     where approval_id = :approvalId;
  expired = nxSqlOk(sqlstate: sqlcode: 'expire approval': res);
  return expired;
end-proc;
