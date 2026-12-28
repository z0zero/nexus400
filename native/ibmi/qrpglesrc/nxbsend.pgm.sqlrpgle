**free
ctl-opt main(nxSendBatch)
        datfmt(*iso)
        decedit('0.')
        reqprexp(*require)
        option(*srcstmt: *nodebugio)
        text('Nexus400 batch command');

/include 'qrpgleref/nxscreen.rpgleinc'
/include 'qrpgleref/nxcore.rpgleinc'
/include 'qrpgleref/nxbchpgm.rpgleinc'

// Messages of the screen helpers go to the job log. This program has no message subfile.
dcl-c JOB_LOG '*';

dcl-ds run_t qualified template inz;
  runId    varchar(20);
  status   varchar(9);
  attempts int(10);
end-ds;

exec sql set option commit = *cs, naming = *sql, datfmt = *iso, closqlcsr = *endactgrp;

// CL cannot build a JSON document. The profile of the job decides which application user acts, as
// it does for the screens.
dcl-proc nxSendBatch;
  dcl-pi *n;
    kind         char(3) const;
    businessDate char(10) const;
    outcome      char(16);
    errorCode    char(7);
    runState     char(9);
    runText      char(80);
  end-pi;

  dcl-ds session likeds(session_t) inz(*likeds);
  dcl-ds answer likeds(answer_t) inz(*likeds);
  dcl-ds run likeds(run_t) inz(*likeds);
  dcl-s payload varchar(200) ccsid(*utf8);

  outcome = 'UNKNOWN';
  clear errorCode;
  clear runState;
  clear runText;
  if not nxOpenSession(JOB_LOG: session);
    runText = 'The application user of the job is not known, see the job log.';
    return;
  endif;

  payload = '{"kind":' + nxJsonString(kind) + ',"businessDate":' + nxJsonString(businessDate)
          + '}';
  nxSendCommand(session: 'BATCH_RUN': nxNewRequestKey(): payload: answer);
  if answer.status <> '';
    outcome = answer.status;
    errorCode = answer.errorCode;
  endif;

  if not readRun(kind: businessDate: run: runText);
    return;
  endif;
  runState = run.status;
  runText = 'Run ' + run.runId + ' is ' + run.status + ', attempt ' + %char(run.attempts) + '.';
  logSteps(run.runId);
end-proc;

dcl-proc readRun;
  dcl-pi *n ind;
    kind         char(3) const;
    businessDate char(10) const;
    run          likeds(run_t);
    problem      char(80);
  end-pi;

  dcl-ds found likeds(run_t) inz(*likeds);

  exec sql
    select run_id, run_status, attempt_count
      into :found
      from V_BATCH_RUN
     where batch_kind = :kind
       and char(business_date) = :businessDate;
  if sqlcode = 100;
    problem = 'No run is recorded.';
    return *off;
  endif;
  if sqlcode < 0;
    problem = 'The run could not be read, SQL ' + %char(sqlcode) + '.';
    return *off;
  endif;
  run = found;
  return *on;
end-proc;

// The job log then tells where a run stands without a look into the database.
dcl-proc logSteps;
  dcl-pi *n;
    runId varchar(20) const;
  end-pi;

  dcl-ds step qualified;
    name     varchar(24);
    status   varchar(9);
    items    int(10);
    journals int(10);
  end-ds;

  exec sql declare stepCursor cursor for
    select step_name, step_status, item_count, journal_count
      from V_BATCH_STEP
     where run_id = :runId
     order by step_no;
  exec sql open stepCursor;
  dow sqlcode >= 0;
    exec sql fetch next from stepCursor into :step;
    if not nxRowRead(sqlcode);
      leave;
    endif;
    nxLog(runId + ' ' + step.name + ' ' + step.status + ', ' + %char(step.items) + ' items, '
          + %char(step.journals) + ' journals');
  enddo;
  if sqlcode < 0;
    nxLog('The steps of ' + runId + ' could not be read, SQL ' + %char(sqlcode));
  endif;
  exec sql close stepCursor;
end-proc;
