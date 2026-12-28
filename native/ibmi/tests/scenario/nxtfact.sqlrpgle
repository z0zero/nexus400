**free
ctl-opt nomain
        datfmt(*iso)
        decedit('0.')
        reqprexp(*require)
        option(*srcstmt: *nodebugio)
        text('Nexus400 test facts');

/include 'tests/scenario/nxtest.rpgleinc'
/include 'qrpgleref/nxcore.rpgleinc'

dcl-pr sendProgramMessage extpgm('QMHSNDPM');
  messageId        char(7) const;
  messageFile      char(20) const;
  messageData      char(100) const options(*varsize);
  dataLength       int(10) const;
  messageType      char(10) const;
  callStackEntry   char(10) const;
  callStackCounter int(10) const;
  messageKey       char(4);
  errorCode        char(8) options(*varsize);
end-pr;

exec sql set option commit = *cs, naming = *sql, datfmt = *iso, closqlcsr = *endactgrp;

dcl-proc tstLastJournal export;
  dcl-pi *n int(20) end-pi;

  dcl-s lastJournal int(20);

  exec sql
    select coalesce(max(journal_no), 0)
      into :lastJournal
      from V_JOURNAL;
  if sqlcode < 0;
    tstFail('The journals could not be read');
  endif;
  return lastJournal;
end-proc;

// tools/seed/build_native_tests.py writes the expected facts in the same form.
dcl-proc tstCollect export;
  dcl-pi *n;
    scenario    like(scenario_t) const;
    side        char(1) const;
    lastJournal int(20) const;
  end-pi;

  dcl-ds res likeds(result_t) inz(*likeds);

  if not collectSteps(scenario: side: lastJournal: res)
     or not collectJournals(scenario: side: lastJournal: res)
     or not collectBalances(scenario: side: res)
     or not collectContracts(scenario: side: res)
     or not collectOpenItems(scenario: side: res)
     or not nxCommit(res);
    nxRollback();
    tstNote(scenario + ': the state could not be read, see the job log');
  endif;
end-proc;

// A step with one request has its outcome and its journal, one with many has a count per outcome.
dcl-proc collectSteps;
  dcl-pi *n ind;
    scenario    like(scenario_t) const;
    side        char(1) const;
    lastJournal int(20) const;
    res         likeds(result_t);
  end-pi;

  exec sql
    insert into TEST_FACT (scenario, side, kind, item, fact_value)
    select :scenario, :side, 'STEP', s.step_id,
           a.outcome concat coalesce(' J' concat varchar(j.label), '')
      from TEST_ANSWER a
      join TEST_STEP s on s.scenario = a.scenario and s.step_no = a.step_no
      left join (select reference, row_number() over(order by journal_no) as label
                   from V_JOURNAL
                  where journal_no > :lastJournal) j on j.reference = a.reference
     where a.scenario = :scenario
       and s.requests = 1;
  if not nxSqlOk(sqlstate: sqlcode: 'collect answers': res);
    return *off;
  endif;
  exec sql
    insert into TEST_FACT (scenario, side, kind, item, fact_value)
    select :scenario, :side, 'STEP', s.step_id concat ' ' concat a.outcome, varchar(count(*))
      from TEST_ANSWER a
      join TEST_STEP s on s.scenario = a.scenario and s.step_no = a.step_no
     where a.scenario = :scenario
       and s.requests > 1
     group by s.step_id, a.outcome;
  return nxSqlOk(sqlstate: sqlcode: 'count answers': res);
end-proc;

dcl-proc collectJournals;
  dcl-pi *n ind;
    scenario    like(scenario_t) const;
    side        char(1) const;
    lastJournal int(20) const;
    res         likeds(result_t);
  end-pi;

  exec sql
    insert into TEST_FACT (scenario, side, kind, item, fact_value)
    with NUMBERED as (
      select journal_no, reference, txn_code, business_date, origin_branch, reversal_of,
             row_number() over(order by journal_no) as label
        from V_JOURNAL
       where journal_no > :lastJournal)
    select :scenario, :side, 'JOURNAL', 'J' concat varchar(j.label),
           j.txn_code concat ' ' concat char(j.business_date) concat ' '
             concat j.origin_branch
             concat coalesce(' reverses J' concat varchar(o.label), '') concat ' '
             concat (select listagg(l.branch_code concat '/' concat l.gl_code concat '/'
                                    concat coalesce(l.account_no, '-') concat '/' concat l.currency
                                    concat '/' concat l.dr_cr concat '/' concat varchar(l.amount),
                                    ' ')
                              within group (order by l.branch_code, l.gl_code,
                                            coalesce(l.account_no, ''), l.currency, l.dr_cr,
                                            l.amount)
                       from V_JOURNAL_LINE l
                      where l.journal_no = j.journal_no)
      from NUMBERED j
      left join NUMBERED o on o.reference = j.reversal_of;
  return nxSqlOk(sqlstate: sqlcode: 'collect journals': res);
end-proc;

dcl-proc collectBalances;
  dcl-pi *n ind;
    scenario like(scenario_t) const;
    side     char(1) const;
    res      likeds(result_t);
  end-pi;

  exec sql
    insert into TEST_FACT (scenario, side, kind, item, fact_value)
    select :scenario, :side, 'ACCOUNT', account_no,
           currency concat ' ' concat account_status concat ' ' concat restriction concat ' '
             concat varchar(ledger_balance) concat ' ' concat varchar(available_balance)
             concat ' ' concat varchar(accrued_interest) concat ' ' concat varchar(accrued_posted)
      from V_ACCOUNT;
  if not nxSqlOk(sqlstate: sqlcode: 'collect accounts': res);
    return *off;
  endif;
  exec sql
    insert into TEST_FACT (scenario, side, kind, item, fact_value)
    select :scenario, :side, 'GL', branch_code concat '/' concat gl_code concat '/' concat currency,
           varchar(decimal(sum(debit_total) - sum(credit_total), 19, 2))
      from V_GL_MOVEMENT
     group by branch_code, gl_code, currency
    having sum(debit_total) <> sum(credit_total);
  return nxSqlOk(sqlstate: sqlcode: 'collect GL balances': res);
end-proc;

// An expected document names only the deposits and loans that are new or changed. So those that
// are the same as in the seed are left out.
dcl-proc collectContracts;
  dcl-pi *n ind;
    scenario like(scenario_t) const;
    side     char(1) const;
    res      likeds(result_t);
  end-pi;

  exec sql
    insert into TEST_FACT (scenario, side, kind, item, fact_value)
    select :scenario, :side, 'DEPOSIT', account_no,
           td_status concat ' ' concat varchar(principal) concat ' ' concat varchar(rate)
             concat ' ' concat char(start_date) concat ' ' concat char(maturity_date)
             concat ' ' concat instruction
      from V_TERM_DEPOSIT;
  if not nxSqlOk(sqlstate: sqlcode: 'collect deposits': res);
    return *off;
  endif;
  exec sql
    insert into TEST_FACT (scenario, side, kind, item, fact_value)
    select :scenario, :side, 'LOAN', l.account_no,
           l.loan_status concat ' ' concat varchar(l.payment) concat ' '
             concat (select listagg(varchar(i.instalment_no) concat ':' concat i.instalment_status
                                    concat ':' concat char(i.due_date) concat ':'
                                    concat varchar(i.principal) concat ':'
                                    concat varchar(i.interest), ' ')
                              within group (order by i.instalment_no)
                       from V_LOAN_INSTALMENT i
                      where i.account_no = l.account_no)
      from V_LOAN l;
  if not nxSqlOk(sqlstate: sqlcode: 'collect loans': res);
    return *off;
  endif;
  exec sql
    delete from TEST_FACT f
     where f.scenario = :scenario
       and f.side = :side
       and f.side <> 'S'
       and f.kind in ('DEPOSIT', 'LOAN')
       and exists (select 1
                     from TEST_FACT s
                    where s.scenario = f.scenario
                      and s.side = 'S'
                      and s.kind = f.kind
                      and s.item = f.item
                      and s.fact_value = f.fact_value);
  return nxSqlOk(sqlstate: sqlcode: 'leave out unchanged contracts': res);
end-proc;

dcl-proc collectOpenItems;
  dcl-pi *n ind;
    scenario like(scenario_t) const;
    side     char(1) const;
    res      likeds(result_t);
  end-pi;

  exec sql
    insert into TEST_FACT (scenario, side, kind, item, fact_value)
    with ITEMS as (
      select 'approvals ' concat operation as item
        from V_APPROVAL
       where approval_status = 'PENDING'
      union all
      select 'exceptions ' concat exception_type
        from V_EXCEPTION
       where exception_status = 'OPEN'
      union all
      select 'suspense ' concat varchar(amount) concat ':' concat reason
        from V_SUSPENSE
       where suspense_status = 'OPEN'
      union all
      select 'orders ' concat rail concat ':' concat varchar(amount) concat ':' concat order_status
        from V_PAYMENT_ORDER
      union all
      select 'riskFlags ' concat rule_code
        from V_RISK_FLAG
       where flag_status = 'OPEN'
      union all
      select 'holds ' concat account_no concat ':' concat varchar(amount)
        from V_HOLD
       where hold_status = 'ACTIVE'
      union all
      select 'tills ' concat user_id concat ':' concat varchar(expected_amount)
        from V_TILL
       where till_status = 'OPEN')
    select :scenario, :side, 'OPEN', item, varchar(count(*))
      from ITEMS
     group by item;
  if not nxSqlOk(sqlstate: sqlcode: 'collect open items': res);
    return *off;
  endif;
  exec sql
    insert into TEST_FACT (scenario, side, kind, item, fact_value)
    select :scenario, :side, 'DAY', 'day', char(business_date) concat ' ' concat day_state
      from V_BUSINESS_DAY;
  return nxSqlOk(sqlstate: sqlcode: 'collect business day': res);
end-proc;

dcl-proc tstCompare export;
  dcl-pi *n;
    scenario   like(scenario_t) const;
    wantedSide char(1) const;
    foundSide  char(1) const;
    testName   varchar(110) const;
  end-pi;

  dcl-ds difference qualified;
    kind   varchar(10);
    item   varchar(100);
    wanted varchar(1500);
    found  varchar(1500);
  end-ds;
  dcl-s differences int(10);

  exec sql declare differenceCursor cursor for
    select coalesce(w.kind, f.kind, ''), coalesce(w.item, f.item, ''),
           coalesce(w.fact_value, 'nothing'), coalesce(f.fact_value, 'nothing')
      from (select kind, item, fact_value
              from TEST_FACT
             where scenario = :scenario
               and side = :wantedSide) w
      full outer join (select kind, item, fact_value
                         from TEST_FACT
                        where scenario = :scenario
                          and side = :foundSide) f on f.kind = w.kind and f.item = w.item
     where w.fact_value is null
        or f.fact_value is null
        or w.fact_value <> f.fact_value
     order by 1, 2
     fetch first 20 rows only;
  exec sql open differenceCursor;
  dow sqlcode >= 0;
    exec sql fetch next from differenceCursor into :difference;
    if sqlcode < 0 or sqlcode = 100;
      leave;
    endif;
    differences += 1;
    if differences = 1;
      tstReport(*off: testName);
    endif;
    tstNote(difference.kind + ' ' + difference.item);
    tstNote('  expected ' + difference.wanted);
    tstNote('  found    ' + difference.found);
  enddo;
  if sqlcode < 0;
    tstReport(*off: testName);
    tstNote('The facts could not be compared, SQLCODE ' + %char(sqlcode));
  elseif differences = 0;
    tstReport(*on: testName);
  endif;
  exec sql close differenceCursor;
end-proc;

dcl-proc tstReport export;
  dcl-pi *n;
    passed   ind const;
    testName varchar(110) const;
  end-pi;

  dcl-ds res likeds(result_t) inz(*likeds);
  dcl-s answer char(1) inz('N');

  if passed;
    answer = 'Y';
  endif;
  exec sql
    insert into TEST_REPORT (passed, line_text)
    values (:answer, :testName);
  // A line that is lost would hide a failure.
  if not nxSqlOk(sqlstate: sqlcode: 'report test': res) or not nxCommit(res);
    tstFail('The test report could not be written');
  endif;
end-proc;

dcl-proc tstNote export;
  dcl-pi *n;
    text varchar(200) const;
  end-pi;

  dcl-ds res likeds(result_t) inz(*likeds);
  dcl-s line varchar(120);

  line = %subst(text: 1: %min(%len(text): %len(line: *max)));
  exec sql
    insert into TEST_REPORT (line_text)
    values (:line);
  if not nxSqlOk(sqlstate: sqlcode: 'write test note': res) or not nxCommit(res);
    tstFail('The test report could not be written');
  endif;
end-proc;

dcl-proc tstFail export;
  dcl-pi *n;
    text varchar(100) const;
  end-pi;

  dcl-ds errorCode qualified;
    provided  int(10) inz(8);
    available int(10) inz(0);
  end-ds;
  dcl-s messageKey char(4);

  sendProgramMessage('CPF9898': 'QCPFMSG   *LIBL     ': text: %len(text): '*ESCAPE': '*PGMBDY': 1
                     : messageKey: errorCode);
end-proc;
