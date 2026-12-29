**free
ctl-opt nomain
        datfmt(*iso)
        decedit('0.')
        reqprexp(*require)
        option(*srcstmt: *nodebugio)
        text('Nexus400 test steps');

/include 'tests/scenario/nxtest.rpgleinc'
/include 'qrpgleref/nxcore.rpgleinc'
/include 'qrpgleref/nxcmd.rpgleinc'

dcl-c MAX_RESULT_NAMES 20;

dcl-ds step_t qualified template inz;
  stepId       varchar(40);
  operation    varchar(24);
  userId       varchar(10);
  channel      varchar(10);
  requestKey   varchar(200);
  keyIsNull    int(5);
  payload      varchar(4000) ccsid(*utf8);
  fault        varchar(24);
  requests     int(10);
  distinctKeys char(1);
end-ds;

dcl-s doc sqltype(clob: 131072) ccsid(*utf8);

exec sql set option commit = *cs, naming = *sql, datfmt = *iso, closqlcsr = *endactgrp;

dcl-proc tstRunStep export;
  dcl-pi *n;
    scenario like(scenario_t) const;
    stepNo   int(10) const;
    worker   int(10) const;
    workers  int(10) const;
  end-pi;

  dcl-ds step likeds(step_t) inz(*likeds);
  dcl-s requestNo int(10);

  if not readStep(scenario: stepNo: step);
    return;
  endif;
  step.payload = fillIn(scenario: step.payload);
  // The interruption test arms a fault of its own, so a step without one leaves it alone.
  if step.fault <> '';
    armFault(step.fault);
  endif;
  for requestNo = worker to step.requests by workers;
    sendRequest(scenario: stepNo: requestNo: step);
  endfor;
  if step.fault <> '';
    armFault('');
  endif;
end-proc;

dcl-proc readStep;
  dcl-pi *n ind;
    scenario like(scenario_t) const;
    stepNo   int(10) const;
    step     likeds(step_t);
  end-pi;

  dcl-ds found likeds(step_t) inz(*likeds);

  exec sql
    select step_id, operation, user_id, channel, coalesce(request_key, ''),
           case when request_key is null then -1 else 0 end, payload, coalesce(fault, ''), requests,
           distinct_keys
      into :found
      from TEST_STEP
     where scenario = :scenario
       and step_no = :stepNo;
  if not nxRowRead(sqlcode);
    tstNote(scenario + ' step ' + %char(stepNo) + ' could not be read, SQL ' + %char(sqlcode));
    return *off;
  endif;
  step = found;
  return *on;
end-proc;

dcl-proc armFault;
  dcl-pi *n;
    point varchar(24) const;
  end-pi;

  if not nxRunCommand('CHGDTAARA DTAARA(*LIBL/NXFAULT *ALL) VALUE(''' + point + ' '')');
    tstNote('Data area NXFAULT could not be changed');
  endif;
end-proc;

// Replaces ${step.member} by what the gate answered to that step.
dcl-proc fillIn;
  dcl-pi *n varchar(4000) ccsid(*utf8);
    scenario like(scenario_t) const;
    payload  varchar(4000) ccsid(*utf8) const;
  end-pi;

  dcl-s text varchar(4000) ccsid(*utf8);
  dcl-s name varchar(100);
  dcl-s first int(10);
  dcl-s last int(10);
  dcl-s dot int(10);

  text = payload;
  first = %scan('${': text);
  dow first > 0;
    last = %scan('}': text: first);
    name = %subst(text: first + 2: last - first - 2);
    dot = %scan('.': name);
    text = %replace(answerOf(scenario: %subst(name: 1: dot - 1): %subst(name: dot + 1)): text: first
                    : last - first + 1);
    first = %scan('${': text: first);
  enddo;
  return text;
end-proc;

dcl-proc answerOf;
  dcl-pi *n varchar(40);
    scenario like(scenario_t) const;
    stepId   varchar(40) const;
    member   varchar(40) const;
  end-pi;

  dcl-s found varchar(40);

  exec sql
    select coalesce(case :member
                      when 'reference' then a.reference
                      when 'approvalId' then a.approval_id
                      when 'result.accountNo' then a.account_no
                      when 'result.cifNo' then a.cif_no
                      when 'result.holdId' then a.hold_id
                      when 'result.vaNo' then a.va_no
                      when 'result.orderId' then a.order_id
                      when 'result.suspenseId' then a.suspense_id
                      when 'result.exceptionId' then a.exception_id
                      when 'result.riskFlags.0' then a.risk_flag_id
                    end, '')
      into :found
      from TEST_ANSWER a
      join TEST_STEP s on s.scenario = a.scenario and s.step_no = a.step_no
     where s.scenario = :scenario
       and s.step_id = :stepId
     order by a.request_no desc
     fetch first 1 row only;
  if not nxRowRead(sqlcode) or found = '';
    tstNote('No earlier answer has ' + stepId + '.' + member + ', SQL ' + %char(sqlcode));
    return '';
  endif;
  return found;
end-proc;

dcl-proc sendRequest;
  dcl-pi *n;
    scenario  like(scenario_t) const;
    stepNo    int(10) const;
    requestNo int(10) const;
    step      likeds(step_t) const;
  end-pi;

  dcl-ds request likeds(jsonDoc_t) inz(*likeds);
  dcl-ds envelope likeds(jsonDoc_t) inz(*likeds);
  dcl-s operation varchar(24);
  dcl-s channel varchar(10);
  dcl-s userId varchar(10);
  dcl-s requestKey varchar(200);
  dcl-s correlation varchar(64);
  dcl-s language varchar(2) inz('en');
  dcl-s httpStatus int(10);
  dcl-s nulls int(5) dim(NX_GATE_PARMS);

  operation = step.operation;
  channel = step.channel;
  userId = step.userId;
  requestKey = step.requestKey;
  if step.distinctKeys = 'Y';
    requestKey += '-' + %char(requestNo);
  endif;
  nulls(4) = step.keyIsNull;
  correlation = 'test-' + scenario + '-' + %char(stepNo) + '-' + %char(requestNo);
  request.length = %len(step.payload);
  request.data = step.payload;
  nxGateProgram = nxOwnObject('NXCMD');
  monitor;
    nxCommandGate(operation: channel: userId: requestKey: correlation: language: request: envelope
                  : httpStatus: nulls);
  on-error *all;
    tstNote(correlation + ': the gate ended with status ' + %char(%status()));
    return;
  endmon;
  storeAnswer(scenario: stepNo: requestNo: correlation: envelope);
end-proc;

dcl-proc storeAnswer;
  dcl-pi *n;
    scenario    like(scenario_t) const;
    stepNo      int(10) const;
    requestNo   int(10) const;
    correlation varchar(64) const;
    envelope    likeds(jsonDoc_t) const;
  end-pi;

  dcl-ds res likeds(result_t) inz(*likeds);
  dcl-s names varchar(200);

  doc_len = envelope.length;
  doc_data = envelope.data;
  names = resultNames();
  // A replayed answer counts as such, whatever it was at first.
  exec sql
    insert into TEST_ANSWER
           (scenario, step_no, request_no, correlation_id, outcome, error_field, business_date,
            result_names, reference, approval_id, account_no, cif_no, hold_id, va_no, order_id,
            suspense_id, exception_id, risk_flag_id)
    select :scenario, :stepNo, :requestNo, :correlation,
           coalesce(json_value(:doc, 'lax $.status' returning varchar(16)), 'NO_STATUS')
             concat case json_value(:doc, 'lax $.replayed' returning varchar(5))
                      when 'true' then ':replayed'
                      else coalesce(':' concat json_value(:doc, 'lax $.error.symbol'
                                                          returning varchar(40)), '') end,
           json_value(:doc, 'lax $.error.field' returning varchar(64)),
           json_value(:doc, 'lax $.businessDate' returning varchar(10)),
           nullif(:names, ''),
           json_value(:doc, 'lax $.reference' returning varchar(20)),
           json_value(:doc, 'lax $.approvalId' returning varchar(20)),
           json_value(:doc, 'lax $.result.accountNo' returning varchar(20)),
           json_value(:doc, 'lax $.result.cifNo' returning varchar(20)),
           json_value(:doc, 'lax $.result.holdId' returning varchar(20)),
           json_value(:doc, 'lax $.result.vaNo' returning varchar(40)),
           json_value(:doc, 'lax $.result.orderId' returning varchar(20)),
           json_value(:doc, 'lax $.result.suspenseId' returning varchar(20)),
           json_value(:doc, 'lax $.result.exceptionId' returning varchar(20)),
           json_value(:doc, 'lax $.result.riskFlags[0]' returning varchar(20))
      from SYSIBM.SYSDUMMY1;
  if not nxSqlOk(sqlstate: sqlcode: 'store test answer': res) or not nxCommit(res);
    nxRollback();
    tstNote('The answer to ' + scenario + ' step ' + %char(stepNo) + ' could not be stored');
  endif;
end-proc;

// The names in the result of the envelope, sorted and separated by blanks. SQL cannot list them, so
// the text of the object is walked.
dcl-proc resultNames;
  dcl-pi *n varchar(200) end-pi;

  dcl-s object varchar(32000) ccsid(*utf8);
  dcl-s quote char(1) ccsid(*utf8) inz('"');
  dcl-s escape char(1) ccsid(*utf8) inz('\');
  dcl-s colon char(1) ccsid(*utf8) inz(':');
  dcl-s openers varchar(2) ccsid(*utf8) inz('{[');
  dcl-s closers varchar(2) ccsid(*utf8) inz('}]');
  dcl-s this char(1) ccsid(*utf8);
  dcl-s names varchar(40) ccsid(*utf8) dim(MAX_RESULT_NAMES);
  dcl-s position int(10);
  dcl-s start int(10);
  dcl-s last int(10);
  dcl-s depth int(10);
  dcl-s count int(10);
  dcl-s inString ind;
  dcl-s text varchar(200);

  exec sql
    select coalesce(json_query(:doc, 'lax $.result' returning varchar(32000) ccsid 1208
                               null on empty error on error), '')
      into :object
      from SYSIBM.SYSDUMMY1;
  if sqlcode < 0;
    return 'unreadable, SQL ' + %char(sqlcode);
  endif;
  for position = 1 to %len(object);
    this = %subst(object: position: 1);
    select;
      when inString and this = escape;
        position += 1;
      when inString and this = quote;
        inString = *off;
        last = position - 1;
      when inString;
        iter;
      when this = quote;
        inString = *on;
        start = position + 1;
      when %scan(this: openers) > 0;
        depth += 1;
      when %scan(this: closers) > 0;
        depth -= 1;
      when depth = 1 and this = colon;
        count += 1;
        names(count) = %subst(object: start: last - start + 1);
    endsl;
  endfor;

  if count = 0;
    return '';
  endif;
  sorta %subarr(names: 1: count);
  for position = 1 to count;
    text += names(position) + ' ';
  endfor;
  return %trimr(text);
end-proc;
