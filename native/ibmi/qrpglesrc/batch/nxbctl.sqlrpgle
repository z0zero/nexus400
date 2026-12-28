**free
ctl-opt nomain
        datfmt(*iso)
        decedit('0.')
        reqprexp(*require)
        option(*srcstmt: *nodebugio)
        text('Nexus400 batch controller');

/include 'qrpgleref/nxbchint.rpgleinc'

// Steps in the order of SPEC section 8.
dcl-c SOD_STEPS 'PRECHECK ROLL_DATE TD_MATURITY LOAN_DUE OPEN_DAY';
dcl-c EOD_STEPS 'PRECHECK EXPIRE_APPROVALS LOAN_AUTODEBIT SAVINGS_ACCRUAL TD_ACCRUAL DORMANCY +
                 RECONCILE GL_SNAPSHOT AUDIT_SEAL CLOSE_DAY';
dcl-c EOM_STEPS 'PRECHECK INTEREST_CAPITALISATION MONTHLY_FEE RECONCILE GL_SNAPSHOT';
dcl-c EOY_STEPS 'PRECHECK PL_CLOSE RECONCILE GL_SNAPSHOT';

dcl-ds calendar_t qualified template inz;
  count    int(10);
  holidays date(*iso) dim(NXR_MAX_HOLIDAYS);
end-ds;

dcl-ds step_t qualified template inz;
  number int(10);
  name   varchar(24);
  status varchar(9);
end-ds;

dcl-ds jobStatus psds qualified;
  library char(10) pos(81);
end-ds;

dcl-s runLockName varchar(21);
dcl-s runLock char(10) dtaara(runLockName);

exec sql set option commit = *cs, naming = *sql, datfmt = *iso, closqlcsr = *endactgrp;

dcl-proc nxCheckBatchFault export;
  dcl-pi *n ind;
    payload likeds(payload_t) const;
    res     likeds(result_t);
  end-pi;

  dcl-s name varchar(24);

  if not nxHas(payload: 'failAtStep');
    return *on;
  endif;
  if nxIsSandbox();
    for-each name in %split(stepsOf(nxRef(payload: 'kind')));
      if name = nxRef(payload: 'failAtStep');
        return *on;
      endif;
    endfor;
  endif;
  nxFail(res: NXE_VALIDATION_FAILED: 'failAtStep');
  return *off;
end-proc;

dcl-proc nxBatchRun export;
  dcl-pi *n;
    ctx     likeds(ctx_t);
    payload likeds(payload_t) const;
    res     likeds(result_t);
  end-pi;

  dcl-ds run likeds(run_t) inz(*likeds);
  dcl-s holding ind;

  holding = holdRunLock(res);
  if not holding;
    return;
  endif;
  run.kind = nxRef(payload: 'kind');
  run.businessDate = %date(nxRef(payload: 'businessDate'): *iso);
  // The run before this one may have moved the day while this command waited for its key.
  if not nxCheckDay(ctx: res)
     or not findRun(run: res)
     or not checkStart(ctx: run: res)
     or not openRun(ctx: run: res);
    return;
  endif;
  if runSteps(ctx: run: nxRef(payload: 'failAtStep'): res)
     and completeRun(run: res)
     and listSteps(run: res);
    res.status = NX_COMPLETED;
  endif;

on-exit;
  if holding;
    releaseRunLock();
  endif;
end-proc;

dcl-proc nxNextBatch export;
  dcl-pi *n ind;
    due likeds(dueBatch_t);
    res likeds(result_t);
  end-pi;

  dcl-ds found likeds(dueBatch_t) inz(*likeds);
  dcl-ds day likeds(ctx_t) inz(*likeds);
  dcl-ds calendar likeds(calendar_t);

  exec sql
    select batch_kind, business_date, status, run_id
      into :found
      from BATCH_RUN
     where status <> 'COMPLETED'
     order by business_date, started_at
     fetch first 1 row only;
  if not nxSqlOk(sqlstate: sqlcode: 'read unfinished run': res);
    return *off;
  endif;
  if nxRowRead(sqlcode);
    due = found;
    return *on;
  endif;

  if not nxCheckDay(day: res) or not loadCalendar(calendar: res);
    return *off;
  endif;
  clear found;
  found.kind = nextKind(day: calendar: res);
  found.businessDate = day.businessDate;
  if found.kind = 'SOD';
    found.businessDate = nxNextBusinessDay(day.businessDate: calendar.holidays: calendar.count);
  endif;
  due = found;
  return res.errorSymbol = '' and not res.retry;
end-proc;

dcl-proc nextKind;
  dcl-pi *n varchar(3);
    day      likeds(ctx_t) const;
    calendar likeds(calendar_t) const;
    res      likeds(result_t);
  end-pi;

  dcl-s kind varchar(3);

  for-each kind in %list('EOD': 'EOM': 'EOY');
    if isInChain(kind: day.businessDate: calendar)
       and not isCompleted(kind: day.businessDate: res);
      return kind;
    endif;
  endfor;
  return 'SOD';
end-proc;

// ---------------------------------------------------------------- One batch at a time

// An object lock belongs to the job and survives every commit. The system releases it when the job
// ends, so a stopped run can be started again at once.
dcl-proc holdRunLock;
  dcl-pi *n ind;
    res likeds(result_t);
  end-pi;

  runLockName = %trimr(jobStatus.library) + '/NXBCHRUN';
  in(e) runLock;
  if %error();
    nxFail(res: NXE_INTERNAL_ERROR: '': 'Data area NXBCHRUN is missing.');
    return *off;
  endif;
  if not nxRunCommand('ALCOBJ OBJ((' + runLockName + ' *DTAARA *EXCLRD)) WAIT(0)');
    nxFail(res: NXE_BATCH_SEQUENCE: '': 'Another batch command is running.');
    return *off;
  endif;
  return *on;
end-proc;

dcl-proc releaseRunLock;
  if not nxRunCommand('DLCOBJ OBJ((' + runLockName + ' *DTAARA *EXCLRD))');
    nxLog('The run lock stays until this job ends');
  endif;
end-proc;

// ---------------------------------------------------------------- Checks before a run

dcl-proc findRun;
  dcl-pi *n ind;
    run likeds(run_t);
    res likeds(result_t);
  end-pi;

  dcl-s status varchar(9);

  exec sql
    select run_id, status, attempt_count
      into :run.runId, :status, :run.attempt
      from BATCH_RUN
     where batch_kind = :run.kind
       and business_date = :run.businessDate
      with rs use and keep exclusive locks;
  if not nxSqlOk(sqlstate: sqlcode: 'read batch run': res);
    return *off;
  endif;
  run.isNew = (sqlcode = 100);
  run.completed = (status = 'COMPLETED');
  return *on;
end-proc;

// Completed, resume, valid date, sequence. A run that stopped skips the last two, because the day
// has already moved.
dcl-proc checkStart;
  dcl-pi *n ind;
    ctx likeds(ctx_t) const;
    run likeds(run_t);
    res likeds(result_t);
  end-pi;

  dcl-ds calendar likeds(calendar_t);
  dcl-s expected date(*iso);

  if run.completed;
    nxFail(res: NXE_BATCH_ALREADY_COMPLETED);
    return *off;
  endif;
  if not loadCalendar(calendar: res);
    return *off;
  endif;
  run.nextDate = nxNextBusinessDay(run.businessDate: calendar.holidays: calendar.count);
  if not run.isNew;
    return *on;
  endif;

  expected = ctx.businessDate;
  if run.kind = 'SOD';
    expected = nxNextBusinessDay(ctx.businessDate: calendar.holidays: calendar.count);
  endif;
  if run.businessDate <> expected
     or not nxIsBusinessDay(run.businessDate: calendar.holidays: calendar.count);
    nxFail(res: NXE_NOT_BUSINESS_DAY: 'businessDate');
    return *off;
  endif;
  if not predecessorsDone(ctx: run.kind: calendar: res);
    nxFail(res: NXE_BATCH_SEQUENCE);
    return *off;
  endif;
  return *on;
end-proc;

// EOD needs an open day. EOM and EOY need a period end and the batches before them. SOD needs the
// whole chain of the date that it leaves.
dcl-proc predecessorsDone;
  dcl-pi *n ind;
    ctx      likeds(ctx_t) const;
    kind     varchar(3) const;
    calendar likeds(calendar_t) const;
    res      likeds(result_t);
  end-pi;

  dcl-s earlier varchar(3);

  if kind = 'EOD';
    return ctx.dayState = 'OPEN';
  endif;
  if kind <> 'SOD' and not isInChain(kind: ctx.businessDate: calendar);
    return *off;
  endif;
  for-each earlier in %list('EOD': 'EOM': 'EOY');
    if earlier = kind;
      leave;
    endif;
    if isInChain(earlier: ctx.businessDate: calendar)
       and not isCompleted(earlier: ctx.businessDate: res);
      return *off;
    endif;
  endfor;
  return *on;
end-proc;

// The chain of a business date is EOD, then EOM on the last day of its month, then EOY on the last
// day of its year.
dcl-proc isInChain;
  dcl-pi *n ind;
    kind         varchar(3) const;
    businessDate date(*iso) const;
    calendar     likeds(calendar_t) const;
  end-pi;

  select;
    when kind = 'EOM';
      return nxIsMonthEnd(businessDate: calendar.holidays: calendar.count);
    when kind = 'EOY';
      return nxIsYearEnd(businessDate: calendar.holidays: calendar.count);
    other;
      return *on;
  endsl;
end-proc;

dcl-proc isCompleted;
  dcl-pi *n ind;
    kind         varchar(3) const;
    businessDate date(*iso) const;
    res          likeds(result_t);
  end-pi;

  dcl-s found int(10);

  exec sql
    select count(*)
      into :found
      from BATCH_RUN
     where batch_kind = :kind
       and business_date = :businessDate
       and status = 'COMPLETED';
  return nxSqlOk(sqlstate: sqlcode: 'read predecessor': res) and found > 0;
end-proc;

dcl-proc loadCalendar;
  dcl-pi *n ind;
    calendar likeds(calendar_t);
    res      likeds(result_t);
  end-pi;

  dcl-s holiday date(*iso);

  clear calendar;
  exec sql declare holidayCursor cursor for
    select holiday_date
      from HOLIDAY
     order by holiday_date
     for read only;
  exec sql open holidayCursor;
  if not nxSqlOk(sqlstate: sqlcode: 'open calendar': res);
    return *off;
  endif;
  dow *on;
    exec sql fetch next from holidayCursor into :holiday;
    if not nxRowRead(sqlcode);
      leave;
    endif;
    // A calendar that has outgrown the array ends the command here instead of losing a holiday.
    calendar.count += 1;
    calendar.holidays(calendar.count) = holiday;
  enddo;
  if not nxSqlOk(sqlstate: sqlcode: 'fetch calendar': res);
    return *off;
  endif;
  exec sql close holidayCursor;
  return nxSqlOk(sqlstate: sqlcode: 'close calendar': res);
end-proc;

// ---------------------------------------------------------------- Run and step records

dcl-proc stepsOf;
  dcl-pi *n varchar(150);
    kind like(ref_t) const;
  end-pi;

  select;
    when kind = 'SOD';
      return SOD_STEPS;
    when kind = 'EOD';
      return EOD_STEPS;
    when kind = 'EOM';
      return EOM_STEPS;
    other;
      return EOY_STEPS;
  endsl;
end-proc;

// The records are committed before the first step, so that a stopped run is visible and can be
// resumed.
dcl-proc openRun;
  dcl-pi *n ind;
    ctx likeds(ctx_t) const;
    run likeds(run_t);
    res likeds(result_t);
  end-pi;

  dcl-s startedAt timestamp;

  run.attempt += 1;
  if run.isNew;
    return insertRun(ctx: run: res) and nxCommit(res);
  endif;
  startedAt = nxNow();
  exec sql
    update BATCH_RUN
       set status = 'RUNNING',
           attempt_count = :run.attempt,
           started_by = :ctx.userId,
           started_at = :startedAt,
           error_detail = null
     where run_id = :run.runId;
  return nxSqlOk(sqlstate: sqlcode: 'resume batch run': res) and nxCommit(res);
end-proc;

dcl-proc insertRun;
  dcl-pi *n ind;
    ctx likeds(ctx_t) const;
    run likeds(run_t);
    res likeds(result_t);
  end-pi;

  dcl-s name varchar(24);
  dcl-s number int(10);
  dcl-s startedAt timestamp;

  run.runId = nxNextId('BR': res);
  if run.runId = '';
    return *off;
  endif;
  startedAt = nxNow();
  exec sql
    insert into BATCH_RUN
           (run_id, batch_kind, business_date, status, started_by, started_at, attempt_count)
    values (:run.runId, :run.kind, :run.businessDate, 'RUNNING', :ctx.userId, :startedAt,
            :run.attempt);
  if not nxSqlOk(sqlstate: sqlcode: 'insert batch run': res);
    return *off;
  endif;
  for-each name in %split(stepsOf(run.kind));
    number += 1;
    exec sql
      insert into BATCH_STEP (run_id, step_no, step_name)
      values (:run.runId, :number, :name);
    if not nxSqlOk(sqlstate: sqlcode: 'insert batch step': res);
      return *off;
    endif;
  endfor;
  return *on;
end-proc;

// The gate commits this together with the stored result of the command.
dcl-proc completeRun;
  dcl-pi *n ind;
    run likeds(run_t) const;
    res likeds(result_t);
  end-pi;

  dcl-s completedAt timestamp;

  completedAt = nxNow();
  exec sql
    update BATCH_RUN
       set status = 'COMPLETED',
           completed_at = :completedAt
     where run_id = :run.runId;
  return nxSqlOk(sqlstate: sqlcode: 'complete batch run': res);
end-proc;

dcl-proc listSteps;
  dcl-pi *n ind;
    run likeds(run_t) const;
    res likeds(result_t);
  end-pi;

  dcl-ds step likeds(step_t) inz(*likeds);
  dcl-s items int(10);
  dcl-s journals int(10);
  dcl-s separator varchar(1);

  exec sql declare stepCursor cursor for
    select step_name, status, item_count, journal_count
      from BATCH_STEP
     where run_id = :run.runId
     order by step_no
     for read only;
  exec sql open stepCursor;
  if not nxSqlOk(sqlstate: sqlcode: 'open steps': res);
    return *off;
  endif;
  nxAddDetail(res: 'runId': run.runId);
  nxAddDetail(res: 'runStatus': 'COMPLETED');
  res.detail += ',"steps":[';
  dow *on;
    exec sql fetch next from stepCursor into :step.name, :step.status, :items, :journals;
    if not nxRowRead(sqlcode);
      leave;
    endif;
    res.detail += separator + '{"step":"' + step.name + '","status":"' + step.status
                + '","itemCount":' + %char(items) + ',"journalCount":' + %char(journals) + '}';
    separator = ',';
  enddo;
  if not nxSqlOk(sqlstate: sqlcode: 'fetch steps': res);
    return *off;
  endif;
  exec sql close stepCursor;
  res.detail += ']';
  return *on;
end-proc;

// ---------------------------------------------------------------- Steps

dcl-proc runSteps;
  dcl-pi *n ind;
    ctx    likeds(ctx_t);
    run    likeds(run_t) const;
    failAt like(ref_t) const;
    res    likeds(result_t);
  end-pi;

  dcl-ds batch likeds(ctx_t);
  dcl-ds step likeds(step_t) inz(*likeds);
  dcl-ds failure likeds(result_t) inz(*likeds);

  // Journals of a batch belong to no user, no request key and no second person.
  batch = ctx;
  batch.userId = 'BATCH';
  batch.channel = 'BATCH';
  batch.requestKey = '';
  batch.businessDate = run.businessDate;

  for-each step.name in %split(stepsOf(run.kind));
    step.number += 1;
    if not readStep(run: step: res);
      return *off;
    endif;
    if step.status = 'COMPLETED';
      iter;
    endif;
    if not runStep(batch: run: step: failAt = step.name: failure);
      nxRollback();
      reportFailure(run: step: failure: res);
      return *off;
    endif;
    // The envelope and the audit record show the date that is current now.
    if step.name = 'ROLL_DATE';
      ctx.businessDate = run.businessDate;
    endif;
  endfor;
  return *on;
end-proc;

dcl-proc readStep;
  dcl-pi *n ind;
    run  likeds(run_t) const;
    step likeds(step_t);
    res  likeds(result_t);
  end-pi;

  exec sql
    select status
      into :step.status
      from BATCH_STEP
     where run_id = :run.runId
       and step_no = :step.number;
  if not nxSqlOk(sqlstate: sqlcode: 'read step': res);
    return *off;
  endif;
  if sqlcode = 100;
    nxFail(res: NXE_INTERNAL_ERROR: '': 'Step ' + step.name + ' has no record.');
    return *off;
  endif;
  return *on;
end-proc;

// Runs the transactions of one step. A transaction that meets a lock conflict is repeated, because
// a failed run needs a person.
dcl-proc runStep;
  dcl-pi *n ind;
    batch    likeds(ctx_t) const;
    run      likeds(run_t) const;
    step     likeds(step_t) const;
    mustFail ind const;
    failure  likeds(result_t);
  end-pi;

  dcl-ds tally likeds(tally_t);
  dcl-s attempt int(10);

  dow not startStep(run: step: failure);
    if not mayRepeat(attempt: failure);
      return *off;
    endif;
  enddo;
  dou not tally.more;
    attempt = 0;
    dow not runPart(batch: run: step: mustFail: tally: failure);
      if not mayRepeat(attempt: failure);
        return *off;
      endif;
    enddo;
  enddo;
  nxLog(run.runId + ' ' + run.kind + ' ' + %char(run.businessDate) + ' completed ' + step.name);
  return *on;
end-proc;

// Takes back a transaction that met a lock conflict and waits before the next attempt. Off when
// the failure is another one, or when the attempts are used up.
dcl-proc mayRepeat;
  dcl-pi *n ind;
    attempt int(10);
    failure likeds(result_t);
  end-pi;

  if not failure.retry;
    return *off;
  endif;
  nxRollback();
  attempt += 1;
  if attempt >= nxMaxAttempts();
    nxFail(failure: NXE_CONCURRENCY_EXHAUSTED);
    return *off;
  endif;
  nxPause(attempt);
  return *on;
end-proc;

dcl-proc startStep;
  dcl-pi *n ind;
    run     likeds(run_t) const;
    step    likeds(step_t) const;
    failure likeds(result_t);
  end-pi;

  dcl-s startedAt timestamp;

  clear failure;
  startedAt = nxNow();
  exec sql
    update BATCH_STEP
       set status = 'RUNNING',
           attempt_count = attempt_count + 1,
           started_at = :startedAt,
           error_detail = null
     where run_id = :run.runId
       and step_no = :step.number;
  return nxSqlOk(sqlstate: sqlcode: 'start step': failure) and nxCommit(failure);
end-proc;

// One transaction: work, markers and step record. The work of a step that must fail is done and
// thrown away, whatever its outcome.
dcl-proc runPart;
  dcl-pi *n ind;
    batch    likeds(ctx_t) const;
    run      likeds(run_t) const;
    step     likeds(step_t) const;
    mustFail ind const;
    tally    likeds(tally_t);
    failure  likeds(result_t);
  end-pi;

  dcl-s done ind;

  clear tally;
  clear failure;
  monitor;
    done = perform(batch: run: step.name: tally: failure);
  on-error *all;
    nxLog('Unexpected status ' + %char(%status()) + ' in step ' + step.name);
    clear failure;
    nxFail(failure: NXE_INTERNAL_ERROR);
    done = *off;
  endmon;
  if mustFail;
    clear failure;
    nxFail(failure: NXE_FAULT_INJECTED);
    return *off;
  endif;
  return done
         and addProgress(run: step: tally: failure)
         and nxCommit(failure);
end-proc;

dcl-proc perform;
  dcl-pi *n ind;
    batch   likeds(ctx_t) const;
    run     likeds(run_t) const;
    name    varchar(24) const;
    tally   likeds(tally_t);
    failure likeds(result_t);
  end-pi;

  select;
    when name = 'PRECHECK' and run.kind = 'EOD';
      return nxEodPrecheck(batch: tally: failure);
    when name = 'PRECHECK';
      return nxPeriodPrecheck(tally: failure);
    when name = 'EXPIRE_APPROVALS';
      return nxExpireApprovals(tally: failure);
    when name = 'LOAN_AUTODEBIT';
      return nxLoanAutodebit(batch: tally: failure);
    when name = 'SAVINGS_ACCRUAL';
      return nxSavingsAccrual(batch: run: tally: failure);
    when name = 'TD_ACCRUAL';
      return nxDepositAccrual(batch: run: tally: failure);
    when name = 'DORMANCY';
      return nxDormancy(run: tally: failure);
    when name = 'RECONCILE';
      return nxReconcileStep(batch: tally: failure);
    when name = 'GL_SNAPSHOT';
      return nxSnapshotStep(run: tally: failure);
    when name = 'AUDIT_SEAL';
      return nxAuditSeal(run: tally: failure);
    when name = 'CLOSE_DAY';
      tally.items = 1;
      return nxMoveDay('CLOSING': 'CLOSED': failure);
    when name = 'INTEREST_CAPITALISATION';
      return nxCapitalise(batch: run: tally: failure);
    when name = 'MONTHLY_FEE';
      return nxMonthlyFee(batch: run: tally: failure);
    when name = 'PL_CLOSE';
      return nxCloseProfit(batch: run: tally: failure);
    when name = 'ROLL_DATE';
      return nxRollDate(run: tally: failure);
    when name = 'TD_MATURITY';
      return nxMatureDeposits(batch: run: tally: failure);
    when name = 'LOAN_DUE';
      return nxLoanDue(batch: run: tally: failure);
    when name = 'OPEN_DAY';
      tally.items = 1;
      return nxMoveDay('OPENING': 'OPEN': failure);
    other;
      nxFail(failure: NXE_INTERNAL_ERROR: '': 'Step ' + name + ' has no program.');
      return *off;
  endsl;
end-proc;

// The counts add up over the transactions of a step, also when a restart did the rest.
dcl-proc addProgress;
  dcl-pi *n ind;
    run     likeds(run_t) const;
    step    likeds(step_t) const;
    tally   likeds(tally_t) const;
    failure likeds(result_t);
  end-pi;

  dcl-s status varchar(9) inz('RUNNING');
  dcl-s completedAt timestamp;
  dcl-s unfinished int(5) inz(-1);

  completedAt = nxNow();
  if not tally.more;
    status = 'COMPLETED';
    unfinished = 0;
  endif;
  exec sql
    update BATCH_STEP
       set status = :status,
           item_count = item_count + :tally.items,
           journal_count = journal_count + :tally.journals,
           completed_at = :completedAt:unfinished
     where run_id = :run.runId
       and step_no = :step.number;
  return nxSqlOk(sqlstate: sqlcode: 'finish step': failure);
end-proc;

// An open till refuses the command, so nothing remains of a run that did not get past it. Every
// other failure keeps the run for a restart.
dcl-proc reportFailure;
  dcl-pi *n;
    run     likeds(run_t) const;
    step    likeds(step_t) const;
    failure likeds(result_t) const;
    res     likeds(result_t);
  end-pi;

  dcl-ds stored likeds(result_t);
  dcl-s refused ind;
  dcl-s attempt int(10);
  dcl-s cause varchar(200);

  refused = (failure.errorSymbol = NXE_TILLS_STILL_OPEN);
  cause = failure.errorSymbol;
  if failure.errorDetail <> '';
    cause += ': ' + failure.errorDetail;
  endif;
  dow not recordFailure(run: step: cause: refused and run.attempt = 1: stored);
    if not mayRepeat(attempt: stored);
      nxRollback();
      nxLog('The failure of ' + run.runId + ' could not be recorded');
      leave;
    endif;
  enddo;
  nxLog(run.runId + ' stopped at ' + step.name + ', ' + cause);

  if refused;
    nxFail(res: NXE_TILLS_STILL_OPEN);
  else;
    nxFail(res: NXE_BATCH_STEP_FAILED: '': run.runId + ' stopped at ' + step.name + '.');
  endif;
end-proc;

dcl-proc recordFailure;
  dcl-pi *n ind;
    run      likeds(run_t) const;
    step     likeds(step_t) const;
    cause    varchar(200) const;
    withdraw ind const;
    stored   likeds(result_t);
  end-pi;

  dcl-s recorded ind;

  clear stored;
  if withdraw;
    recorded = withdrawRun(run: stored);
  else;
    recorded = markFailed(run: step: cause: stored);
  endif;
  return recorded and nxCommit(stored);
end-proc;

dcl-proc withdrawRun;
  dcl-pi *n ind;
    run    likeds(run_t) const;
    stored likeds(result_t);
  end-pi;

  exec sql
    delete from BATCH_STEP
     where run_id = :run.runId;
  if not nxSqlOk(sqlstate: sqlcode: 'withdraw steps': stored);
    return *off;
  endif;
  exec sql
    delete from BATCH_RUN
     where run_id = :run.runId;
  return nxSqlOk(sqlstate: sqlcode: 'withdraw batch run': stored);
end-proc;

dcl-proc markFailed;
  dcl-pi *n ind;
    run    likeds(run_t) const;
    step   likeds(step_t) const;
    cause  varchar(200) const;
    stored likeds(result_t);
  end-pi;

  dcl-s detail varchar(200);

  exec sql
    update BATCH_STEP
       set status = 'FAILED',
           error_detail = :cause
     where run_id = :run.runId
       and step_no = :step.number;
  if not nxSqlOk(sqlstate: sqlcode: 'fail step': stored);
    return *off;
  endif;
  detail = step.name + ' failed.';
  exec sql
    update BATCH_RUN
       set status = 'FAILED',
           error_detail = :detail
     where run_id = :run.runId;
  return nxSqlOk(sqlstate: sqlcode: 'fail batch run': stored);
end-proc;
