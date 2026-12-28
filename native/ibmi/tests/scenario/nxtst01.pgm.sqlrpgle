**free
ctl-opt main(nxTestScenario)
        datfmt(*iso)
        decedit('0.')
        reqprexp(*require)
        option(*srcstmt: *nodebugio)
        text('Nexus400 scenario test');

/include 'tests/scenario/nxtest.rpgleinc'
/include 'qrpgleref/nxcore.rpgleinc'

exec sql set option commit = *cs, naming = *sql, datfmt = *iso, closqlcsr = *endactgrp;

// The caller loads the synthetic data before each call. NXTEST does it with NXRESET.
dcl-proc nxTestScenario;
  dcl-pi *n;
    wanted       char(6) const;
    lastScenario char(6);
    jobs         char(3) const;
  end-pi;

  dcl-ds chosen qualified inz;
    scenario     like(scenario_t);
    title        varchar(100);
    businessDate varchar(10);
    steps        int(10);
  end-ds;
  dcl-s workers int(10);
  dcl-s lastJournal int(20);
  dcl-s stepNo int(10);
  dcl-s testName varchar(110);

  if not nxIsSandbox();
    tstFail('This is not a sandbox, no scenario was run');
  endif;

  exec sql
    select s.scenario, s.title, coalesce(char(s.business_date), ''),
           (select count(*) from TEST_STEP p where p.scenario = s.scenario)
      into :chosen
      from TEST_SCENARIO s
     where s.scenario > :lastScenario
       and (s.scenario = :wanted or :wanted = '*ALL')
     order by s.scenario
     fetch first 1 row only;
  if sqlcode < 0;
    tstFail('The scenarios could not be read');
  endif;
  if sqlcode = 100;
    lastScenario = '';
    return;
  endif;
  lastScenario = chosen.scenario;
  workers = %int(jobs);

  startOver(chosen.scenario: chosen.businessDate);
  lastJournal = tstLastJournal();
  tstCollect(chosen.scenario: TST_SEED: lastJournal);
  for stepNo = 1 to chosen.steps;
    if workers > 1 and requestsOf(chosen.scenario: stepNo) > 1;
      runTogether(chosen.scenario: stepNo: jobs);
    else;
      tstRunStep(chosen.scenario: stepNo: 1: 1);
    endif;
  endfor;
  tstCollect(chosen.scenario: TST_ACTUAL: lastJournal);
  tstForgetUnchanged(chosen.scenario);

  testName = chosen.scenario + ' ' + chosen.title;
  if workers > 1;
    testName = chosen.scenario + ' in ' + %char(workers) + ' jobs';
  endif;
  tstCompare(chosen.scenario: TST_EXPECTED: TST_ACTUAL: testName);
end-proc;

// Removes what an earlier run of the scenario left in the test tables and opens its business day.
dcl-proc startOver;
  dcl-pi *n;
    scenario     like(scenario_t) const;
    businessDate varchar(10) const;
  end-pi;

  dcl-ds res likeds(result_t) inz(*likeds);

  exec sql
    delete from TEST_ANSWER
     where scenario = :scenario;
  if not nxSqlOk(sqlstate: sqlcode: 'delete old answers': res);
    tstFail('Old answers could not be deleted');
  endif;
  exec sql
    delete from TEST_FACT
     where scenario = :scenario
       and side in ('S', 'A');
  if not nxSqlOk(sqlstate: sqlcode: 'delete old facts': res);
    tstFail('Old facts could not be deleted');
  endif;
  if businessDate <> '';
    // SPEC section 11: only the open business day moves. The day before it stays before it.
    exec sql
      update BUSINESS_DAY
         set business_date = date(:businessDate),
             previous_date = min(previous_date, date(:businessDate) - 1 day)
       where id = 1;
    if not nxSqlOk(sqlstate: sqlcode: 'move business day': res);
      tstFail('The business day could not be moved');
    endif;
  endif;
  // The gate runs in another activation group and would wait for the rows changed here.
  if not nxCommit(res);
    tstFail('The preparation could not be committed');
  endif;
end-proc;

dcl-proc requestsOf;
  dcl-pi *n int(10);
    scenario like(scenario_t) const;
    stepNo   int(10) const;
  end-pi;

  dcl-s requests int(10);

  exec sql
    select requests
      into :requests
      from TEST_STEP
     where scenario = :scenario
       and step_no = :stepNo;
  if sqlcode < 0 or sqlcode = 100;
    tstFail('The steps could not be read');
  endif;
  return requests;
end-proc;

dcl-proc runTogether;
  dcl-pi *n;
    scenario like(scenario_t) const;
    stepNo   int(10) const;
    jobs     char(3) const;
  end-pi;

  dcl-s ended char(1);

  nxRollback();
  nxTestFanOut(scenario: %char(stepNo): jobs: ended);
  if ended <> 'Y';
    tstNote(scenario + ': not every job ended, see their job logs');
  endif;
end-proc;
