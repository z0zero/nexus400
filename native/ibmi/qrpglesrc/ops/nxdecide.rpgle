**free
ctl-opt nomain
        datfmt(*iso)
        decedit('0.')
        reqprexp(*require)
        option(*srcstmt: *nodebugio)
        text('Nexus400 approve and reject');

/include 'qrpgleref/nxops.rpgleinc'

dcl-proc nxApprove export;
  dcl-pi *n;
    ctx     likeds(ctx_t);
    payload likeds(payload_t) const;
    res     likeds(result_t);
  end-pi;

  dcl-ds approval likeds(approval_t);
  dcl-ds effect likeds(ctx_t);
  dcl-ds request likeds(payload_t);

  if not nxLoadApproval(nxRef(payload: 'approvalId'): *on: approval: res)
     or not nxCheckDecision(ctx: approval: *on: res);
    return;
  endif;

  // The effect belongs to the maker and to the request, so the journal can be traced to both. The
  // audit record of the approval itself keeps the checker and the checker's request key.
  effect = ctx;
  effect.channel = approval.channel;
  effect.requestKey = approval.requestKey;
  effect.correlationId = approval.correlationId;
  effect.checker = ctx.userId;
  effect.checkerRole = ctx.roleCode;
  effect.originBranch = approval.originBranch;
  effect.tillId = approval.tillId;
  effect.approvalId = approval.approvalId;
  effect.approving = *on;
  if not nxSetActor(effect: approval.maker: res)
     or not nxSetOperation(effect: approval.operation: res)
     or not nxCheckDay(effect: res)
     or not nxParsePayload(approval.operation: approval.payload: request: res);
    return;
  endif;

  nxDispatch(effect: request: res);
  if res.errorSymbol <> '' or res.retry;
    return;
  endif;
  if nxStoreDecision(ctx: approval.approvalId: 'APPROVED': '': res.reference: res);
    res.approvalId = approval.approvalId;
    addDetail(res: '"approvalStatus":"APPROVED"');
  endif;
end-proc;

dcl-proc nxReject export;
  dcl-pi *n;
    ctx     likeds(ctx_t);
    payload likeds(payload_t) const;
    res     likeds(result_t);
  end-pi;

  dcl-ds approval likeds(approval_t);

  if not nxLoadApproval(nxRef(payload: 'approvalId'): *off: approval: res)
     or not nxCheckDecision(ctx: approval: *off: res);
    return;
  endif;
  if nxStoreDecision(ctx: approval.approvalId: 'REJECTED': nxText(payload: 'reason'): '': res);
    res.status = NX_COMPLETED;
    res.approvalId = approval.approvalId;
    addDetail(res: '"approvalStatus":"REJECTED"');
  endif;
end-proc;

dcl-proc addDetail;
  dcl-pi *n;
    res     likeds(result_t);
    members varchar(200) const;
  end-pi;

  if res.detail <> '';
    res.detail += ',';
  endif;
  res.detail += members;
end-proc;
