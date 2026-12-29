**free
ctl-opt nomain
        datfmt(*iso)
        decedit('0.')
        reqprexp(*require)
        option(*srcstmt: *nodebugio)
        text('Nexus400 test facts');

/include 'tests/scenario/nxtest.rpgleinc'
/include 'qrpgleref/nxcore.rpgleinc'

// More lines than this say nothing new about a failed scenario.
dcl-c MAX_DIFFERENCES 20;

dcl-pr sendProgramMessage extpgm('QSYS/QMHSNDPM');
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
     or not collectBatches(scenario: side: res)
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
           a.outcome concat coalesce(' J' concat varchar(j.seq_no), '')
      from TEST_ANSWER a
      join TEST_STEP s on s.scenario = a.scenario and s.step_no = a.step_no
      left join (select reference, row_number() over(order by journal_no) as seq_no
                   from V_JOURNAL
                  where journal_no > :lastJournal) j on j.reference = a.reference
     where a.scenario = :scenario
       and s.requests = 1;
  if not nxSqlOk(sqlstate: sqlcode: 'collect answers': res);
    return *off;
  endif;
  // What else the answer says, and the day of the audit record.
  exec sql
    insert into TEST_FACT (scenario, side, kind, item, fact_value)
    with SINGLE as (
      select s.step_id, a.error_field, a.business_date, a.result_names, a.correlation_id
        from TEST_ANSWER a
        join TEST_STEP s on s.scenario = a.scenario and s.step_no = a.step_no
       where a.scenario = :scenario
         and s.requests = 1)
    select :scenario, :side, 'FIELD', step_id, error_field
      from SINGLE
     where error_field is not null
    union all
    select :scenario, :side, 'RESULT', step_id, result_names
      from SINGLE
     where result_names is not null
    union all
    select :scenario, :side, 'DATES', x.step_id,
           coalesce(x.business_date, 'none') concat ' '
             concat coalesce(char(r.business_date), 'none')
      from SINGLE x
      left join V_AUDIT r on r.correlation_id = x.correlation_id;
  if not nxSqlOk(sqlstate: sqlcode: 'collect parts of answers': res);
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
             row_number() over(order by journal_no) as seq_no
        from V_JOURNAL
       where journal_no > :lastJournal)
    select :scenario, :side, 'JOURNAL', 'J' concat varchar(j.seq_no),
           j.txn_code concat ' ' concat char(j.business_date) concat ' '
             concat j.origin_branch
             concat coalesce(' reverses ' concat coalesce('J' concat varchar(o.seq_no),
                                                          j.reversal_of), '') concat ' '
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
  if not nxSqlOk(sqlstate: sqlcode: 'collect journals': res);
    return *off;
  endif;
  exec sql
    insert into TEST_FACT (scenario, side, kind, item, fact_value)
    with NUMBERED as (
      select narrative, row_number() over(order by journal_no) as seq_no
        from V_JOURNAL
       where journal_no > :lastJournal)
    select :scenario, :side, 'NARRATIVE', 'J' concat varchar(seq_no), narrative
      from NUMBERED
     where narrative is not null;
  return nxSqlOk(sqlstate: sqlcode: 'collect narratives': res);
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
  return nxSqlOk(sqlstate: sqlcode: 'collect loans': res);
end-proc;

// The runs in the order in which they first started, each with its steps.
dcl-proc collectBatches;
  dcl-pi *n ind;
    scenario like(scenario_t) const;
    side     char(1) const;
    res      likeds(result_t);
  end-pi;

  exec sql
    insert into TEST_FACT (scenario, side, kind, item, fact_value)
    select :scenario, :side, 'BATCH',
           varchar(row_number() over(order by r.started_at, length(r.run_id), r.run_id)),
           r.batch_kind concat ' ' concat char(r.business_date) concat ' ' concat r.run_status
             concat ' ' concat varchar(r.attempt_count) concat ' '
             concat (select listagg(s.step_name concat ':' concat s.step_status concat ':'
                                    concat varchar(s.item_count) concat ':'
                                    concat varchar(s.journal_count), ' ')
                              within group (order by s.step_no)
                       from V_BATCH_STEP s
                      where s.run_id = r.run_id)
      from V_BATCH_RUN r;
  return nxSqlOk(sqlstate: sqlcode: 'collect batch runs': res);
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
      select 'riskFlags ' concat rule_code concat ':' concat varchar(amount)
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

// An expected document names only the deposits and loans that are new or changed. So those that
// are the same as in the seed are left out before the comparison.
dcl-proc tstForgetUnchanged export;
  dcl-pi *n;
    scenario like(scenario_t) const;
  end-pi;

  dcl-ds res likeds(result_t) inz(*likeds);

  exec sql
    delete from TEST_FACT f
     where f.scenario = :scenario
       and f.side = 'A'
       and f.kind in ('DEPOSIT', 'LOAN')
       and exists (select 1
                     from TEST_FACT s
                    where s.scenario = f.scenario
                      and s.side = 'S'
                      and s.kind = f.kind
                      and s.item = f.item
                      and s.fact_value = f.fact_value);
  if not nxSqlOk(sqlstate: sqlcode: 'leave out unchanged contracts': res) or not nxCommit(res);
    tstFail('Unchanged contracts could not be left out');
  endif;
end-proc;

dcl-proc tstCompare export;
  dcl-pi *n;
    scenario   like(scenario_t) const;
    wantedSide char(1) const;
    foundSide  char(1) const;
    testName   varchar(110) const;
  end-pi;

  dcl-ds difference qualified dim(MAX_DIFFERENCES);
    kind   varchar(10);
    item   varchar(100);
    wanted varchar(1500) ccsid(*utf8);
    found  varchar(1500) ccsid(*utf8);
  end-ds;
  dcl-ds next likeds(difference);
  dcl-s differences int(10);
  dcl-s i int(10);
  dcl-s readError int(10);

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
     order by 1, 2;
  exec sql open differenceCursor;
  dow sqlcode >= 0 and differences < MAX_DIFFERENCES;
    exec sql fetch next from differenceCursor into :next;
    if not nxRowRead(sqlcode);
      leave;
    endif;
    differences += 1;
    difference(differences) = next;
  enddo;
  if sqlcode < 0;
    readError = sqlcode;
  endif;
  exec sql close differenceCursor;

  // Written after the cursor is closed, because every line is committed.
  tstReport(readError = 0 and differences = 0: testName);
  if readError <> 0;
    tstNote('The facts could not be compared, SQLCODE ' + %char(readError));
  endif;
  for i = 1 to differences;
    tstNote(difference(i).kind + ' ' + difference(i).item);
    tstNote('  expected ' + difference(i).wanted);
    tstNote('  found    ' + difference(i).found);
  endfor;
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

// A long text goes on in the next lines.
dcl-proc tstNote export;
  dcl-pi *n;
    text varchar(1600) const;
  end-pi;

  dcl-ds res likeds(result_t) inz(*likeds);
  dcl-s line varchar(120);
  dcl-s first int(10);

  for first = 1 to %len(text) by %len(line: *max);
    line = %subst(text: first: %min(%len(line: *max): %len(text) - first + 1));
    exec sql
      insert into TEST_REPORT (line_text)
      values (:line);
    if not nxSqlOk(sqlstate: sqlcode: 'write test note': res) or not nxCommit(res);
      tstFail('The test report could not be written');
    endif;
  endfor;
end-proc;

dcl-proc tstFail export;
  dcl-pi *n;
    text varchar(100) const;
  end-pi;

  dcl-ds errorCode qualified;
    bytesProvided  int(10) inz(0);
    bytesAvailable int(10) inz(0);
  end-ds;
  dcl-s messageKey char(4);

  nxRollback();
  // *PGMBDY is the program entry of the test program, one entry above it is the caller.
  sendProgramMessage('CPF9898': 'QCPFMSG   *LIBL     ': text: %len(text): '*ESCAPE': '*PGMBDY': 1
                     : messageKey: errorCode);
end-proc;
