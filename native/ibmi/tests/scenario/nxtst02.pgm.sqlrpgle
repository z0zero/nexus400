**free
ctl-opt main(nxTestInterrupt)
        datfmt(*iso)
        decedit('0.')
        reqprexp(*require)
        option(*srcstmt: *nodebugio)
        text('Nexus400 interruption test');

/include 'tests/scenario/nxtest.rpgleinc'
/include 'qrpgleref/nxcore.rpgleinc'

// Facts of this test are kept apart from those of the scenario whose first step is interrupted.
dcl-c TEST_KEY 'BREAK';

exec sql set option commit = *cs, naming = *sql, datfmt = *iso, closqlcsr = *endactgrp;

// Keeps its value from one call to the next, because activation group NXTAG stays.
dcl-s seedJournal int(20);

// NXTINT ends another job while that one waits between debit and credit. This program looks at the
// database before, during and after.
dcl-proc nxTestInterrupt;
  dcl-pi *n;
    action   char(6) const;
    scenario char(6) const;
    answer   char(1);
  end-pi;

  dcl-s ok ind inz(*on);

  if not nxIsSandbox();
    tstFail('This is not a sandbox, nothing was interrupted');
  endif;
  select;
    when action = 'SEED';
      forgetFacts();
      seedJournal = tstLastJournal();
      tstCollect(TEST_KEY: TST_SEED: seedJournal);
    when action = 'HELD';
      ok = debitIsOpen();
    when action = 'UNDONE';
      ok = nothingIsLeft(scenario);
    other;
      tstFail('Unknown action ' + action);
  endsl;
  answer = 'N';
  if ok;
    answer = 'Y';
  endif;
  // No lock and no open transaction may stay behind while the other job works.
  nxRollback();
end-proc;

dcl-proc forgetFacts;
  dcl-ds res likeds(result_t) inz(*likeds);

  exec sql
    delete from TEST_FACT
     where scenario = :TEST_KEY;
  if not nxSqlOk(sqlstate: sqlcode: 'delete old facts': res);
    tstFail('Old facts could not be deleted');
  endif;
end-proc;

// *on when a debit is written and not committed: only an uncommitted read shows it.
dcl-proc debitIsOpen;
  dcl-pi *n ind end-pi;

  dcl-s changed int(10);

  exec sql
    select count(*)
      into :changed
      from ACCOUNT a
      join TEST_FACT s on s.scenario = :TEST_KEY
                      and s.side = 'S'
                      and s.kind = 'ACCOUNT'
                      and s.item = a.account_no
     where locate(' ' concat varchar(a.ledger_balance) concat ' ', s.fact_value) = 0
      with ur;
  return (sqlcode >= 0 and changed > 0);
end-proc;

dcl-proc nothingIsLeft;
  dcl-pi *n ind;
    scenario like(scenario_t) const;
  end-pi;

  dcl-s records int(10);

  tstCollect(TEST_KEY: TST_ACTUAL: seedJournal);
  tstCompare(TEST_KEY: TST_SEED: TST_ACTUAL
             : 'A job that ends between debit and credit changes nothing');

  exec sql
    select count(*)
      into :records
      from IDEMPOTENCY_RECORD r
      join TEST_STEP s on s.request_key = r.request_key
     where s.scenario = :scenario;
  tstReport(sqlcode >= 0 and records = 0: 'The request key of the ended job is still free');
  tstNote('The next test sends the request of the ended job once more');
  return *on;
end-proc;
