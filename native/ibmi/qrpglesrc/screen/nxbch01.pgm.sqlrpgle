**free
ctl-opt datfmt(*iso)
        decedit('0.')
        reqprexp(*no)
        option(*srcstmt: *nodebugio)
        text('Nexus400 batch monitor, 5250');

dcl-f nxbch01d workstn indds(keys) sfile(RUNSFL: rowNo) sfile(STEPSFL: stepRow);

/include 'qrpgleref/nxscreen.rpgleinc'
/include 'qrpgleref/nxcore.rpgleinc'
/include 'qrpgleref/nxbchpgm.rpgleinc'

dcl-c PROGRAM 'NXBCH01';
dcl-c MAX_ROWS 200;

dcl-c OPT_STEPS '5';

dcl-ds keys qualified len(99);
  exit         ind pos(3);
  refresh      ind pos(5);
  start        ind pos(10);
  cancel       ind pos(12);
  listShown    ind pos(31);
  listControl  ind pos(32);
  listCleared  ind pos(33);
  listEnded    ind pos(34) inz(*on);
  stepsShown   ind pos(35);
  stepsControl ind pos(36);
  stepsCleared ind pos(37);
  mayStart     ind pos(41);
  optionError  ind pos(62);
  messageEnd   ind pos(90) inz(*on);
end-ds;

// The batch that has to run next, as program NXBDUE tells it. A blank kind means that it could not.
dcl-ds next qualified;
  kind         char(3);
  businessDate char(10);
  state        char(9);
end-ds;

dcl-ds session likeds(session_t);
dcl-s rowNo zoned(4: 0);
dcl-s stepRow zoned(4: 0);
dcl-s mayRead ind;

exec sql set option commit = *cs, naming = *sql, datfmt = *iso, closqlcsr = *endactgrp;

PGMQ = PROGRAM;
nxDueProgram = nxOwnObject('NXBDUE');
nxSubmitProgram = nxOwnObject('NXBSBM');
loadRuns();

dow not keys.exit and not keys.cancel;
  write FOOT;
  write MSGCTL;
  exfmt RUNCTL;
  nxClearMessages(PROGRAM);
  select;
    when keys.exit or keys.cancel;
      leave;
    when keys.start;
      confirmStart();
    when not keys.refresh;
      openChoice();
  endsl;
  if not keys.exit and not keys.optionError;
    loadRuns();
  endif;
enddo;
*inlr = *on;
return;

dcl-proc openMonitor;
  dcl-pi *n ind end-pi;

  dcl-s reads int(10);
  dcl-s starts int(10);

  if not nxOpenSession(PROGRAM: session);
    return *off;
  endif;
  USERID = session.userId;
  BRANCH = session.branchCode;
  exec sql
    select count(case when p.permission_code = 'batch:read' then 1 end),
           count(case when p.permission_code = 'batch:run' then 1 end)
      into :reads, :starts
      from APP_USER u
      join ROLE_PERMISSION p on p.role_code = u.role_code
     where u.user_id = :session.userId;
  if sqlcode < 0;
    nxSayNoRow(PROGRAM: sqlcode: NXE_NOT_FOUND);
    return *off;
  endif;
  mayRead = (reads > 0);
  keys.mayStart = (starts > 0);
  if not mayRead;
    nxSayError(PROGRAM: NXE_FORBIDDEN);
  endif;
  return mayRead;
end-proc;

dcl-proc loadRuns;
  dcl-ds row qualified;
    runId        char(12);
    kind         char(3);
    businessDate date(*iso);
    status       char(9);
    attempts     packed(3: 0);
    startedAt    char(16);
    startedBy    char(8);
  end-ds;

  keys.listShown = *off;
  keys.listControl = *off;
  keys.listCleared = *on;
  write RUNCTL;
  keys.listCleared = *off;
  keys.listControl = *on;
  keys.optionError = *off;
  rowNo = 0;
  if not mayRead and not openMonitor();
    return;
  endif;
  readNextBatch();

  exec sql declare runCursor cursor for
    select varchar(run_id, 12), batch_kind, business_date, run_status,
           decimal(attempt_count, 3, 0),
           varchar(varchar_format(started_at, 'YYYY-MM-DD HH24:MI'), 16),
           varchar(substr(started_by, 1, 8), 8)
      from V_BATCH_RUN
     order by started_at desc, run_id desc
     fetch first 200 rows only;
  exec sql open runCursor;
  dow sqlcode >= 0 and rowNo < MAX_ROWS;
    exec sql fetch next from runCursor into :row;
    if not nxRowRead(sqlcode);
      leave;
    endif;
    OPT = '';
    RUNID = row.runId;
    KIND = row.kind;
    RUNDATE = %char(row.businessDate: *iso);
    STATUS = row.status;
    ATTEMPTS = row.attempts;
    STARTED = row.startedAt;
    STARTER = row.startedBy;
    rowNo += 1;
    write RUNSFL;
  enddo;
  if sqlcode < 0;
    nxSay(PROGRAM: 'NXS0019');
  endif;
  exec sql close runCursor;
  // Showing an empty subfile is an error of the display file.
  keys.listShown = (rowNo > 0);
end-proc;

dcl-proc readNextBatch;
  // The batch can have moved the business day since the last look.
  if not nxOpenSession(PROGRAM: session);
    return;
  endif;
  BUSDATE = %char(session.businessDate: *iso);

  nxShowDueBatch(next.kind: next.businessDate: next.state);
  select;
    when next.kind = '';
      clear NEXTTEXT;
      nxSay(PROGRAM: 'NXS0024');
      return;
    when next.state = 'FAILED';
      NEXTTEXT = 'has stopped';
    when next.state = 'RUNNING';
      NEXTTEXT = 'runs or was interrupted';
    other;
      NEXTTEXT = 'has not started';
  endsl;
  NEXTTEXT = next.kind + ' of ' + next.businessDate + ' ' + NEXTTEXT;
end-proc;

// Opens the first marked run. With a wrong option the row is highlighted and stays on the list.
dcl-proc openChoice;
  keys.optionError = *off;
  if not keys.listShown;
    return;
  endif;
  readc RUNSFL;
  dow not %eof(nxbch01d) and OPT = '';
    readc RUNSFL;
  enddo;
  if %eof(nxbch01d);
    return;
  endif;
  if OPT <> OPT_STEPS;
    keys.optionError = *on;
    update RUNSFL;
    nxSay(PROGRAM: 'NXS0023');
    return;
  endif;
  showSteps(%trim(RUNID));
end-proc;

dcl-proc showSteps;
  dcl-pi *n;
    batchRun varchar(20) const;
  end-pi;

  dow *on;
    if not readRun(batchRun);
      return;
    endif;
    loadSteps(batchRun);
    write STEPFOOT;
    write MSGCTL;
    exfmt STEPCTL;
    nxClearMessages(PROGRAM);
    if not keys.refresh;
      leave;
    endif;
  enddo;
  // F12 goes back to the list only.
  keys.cancel = *off;
end-proc;

dcl-proc readRun;
  dcl-pi *n ind;
    batchRun varchar(20) const;
  end-pi;

  dcl-ds run qualified;
    kind         char(3);
    businessDate date(*iso);
    status       varchar(9);
    attempts     int(10);
    error1       char(50);
    error2       char(50);
  end-ds;

  exec sql
    select batch_kind, business_date, run_status, attempt_count,
           varchar(substr(coalesce(error_detail, ''), 1, 50), 50),
           varchar(substr(coalesce(error_detail, ''), 51, 50), 50)
      into :run
      from V_BATCH_RUN
     where run_id = :batchRun;
  if not nxRowRead(sqlcode);
    nxSayNoRow(PROGRAM: sqlcode: NXE_NOT_FOUND);
    return *off;
  endif;
  RUNID = batchRun;
  RUNTEXT = run.kind + ' of ' + %char(run.businessDate: *iso) + ' is ' + run.status
          + ', attempt ' + %char(run.attempts);
  ERROR1 = run.error1;
  ERROR2 = run.error2;
  return *on;
end-proc;

dcl-proc loadSteps;
  dcl-pi *n;
    batchRun varchar(20) const;
  end-pi;

  dcl-ds step qualified;
    number   packed(2: 0);
    name     char(24);
    status   char(9);
    items    packed(7: 0);
    journals packed(7: 0);
    endedAt  char(14);
  end-ds;

  keys.stepsShown = *off;
  keys.stepsControl = *off;
  keys.stepsCleared = *on;
  write STEPCTL;
  keys.stepsCleared = *off;
  keys.stepsControl = *on;
  stepRow = 0;

  exec sql declare stepCursor cursor for
    select decimal(step_no, 2, 0), step_name, step_status, decimal(item_count, 7, 0),
           decimal(journal_count, 7, 0),
           varchar(coalesce(varchar_format(completed_at, 'MM-DD HH24:MI:SS'), ''), 14)
      from V_BATCH_STEP
     where run_id = :batchRun
     order by step_no;
  exec sql open stepCursor;
  dow sqlcode >= 0;
    exec sql fetch next from stepCursor into :step;
    if not nxRowRead(sqlcode);
      leave;
    endif;
    STEPNO = step.number;
    STEPNAME = step.name;
    STEPSTS = step.status;
    ITEMS = step.items;
    JOURNALS = step.journals;
    ENDED = step.endedAt;
    stepRow += 1;
    write STEPSFL;
  enddo;
  if sqlcode < 0;
    nxSay(PROGRAM: 'NXS0019');
  endif;
  exec sql close stepCursor;
  keys.stepsShown = (stepRow > 0);
end-proc;

dcl-proc confirmStart;
  dcl-s job char(28);

  if next.kind = '';
    nxSay(PROGRAM: 'NXS0024');
    return;
  endif;
  if next.state = 'NEW';
    EFFECT1 = 'All steps run, from the first one to the last.';
    clear EFFECT2;
  else;
    EFFECT1 = 'The run goes on with the first step that is not done.';
    EFFECT2 = 'If a job still works on it, the new job is refused and changes nothing.';
  endif;

  dow *on;
    write MSGCTL;
    exfmt START;
    nxClearMessages(PROGRAM);
    if keys.exit or keys.cancel;
      keys.cancel = *off;
      return;
    endif;
    if keys.start;
      leave;
    endif;
    nxSay(PROGRAM: 'NXS0022');
  enddo;

  // The job names the batch that the user saw. If that one is done by then, the gate refuses it.
  nxSubmitBatch(next.kind: next.businessDate: '': job);
  if job = '';
    nxSay(PROGRAM: 'NXS0021');
  else;
    nxSay(PROGRAM: 'NXS0020': %subst(job: 1: 6));
  endif;
end-proc;
