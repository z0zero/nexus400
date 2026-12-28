**free
ctl-opt main(spike)
        datfmt(*iso)
        reqprexp(*no)
        option(*srcstmt: *nodebugio)
        text('Nexus400 toolchain proof');

// The first program to compile and run on a real system. It proves the compiler, the SQL
// precompiler, a journaled table, commit and rollback, and nothing about Nexus400. Table NXSPIKE
// must exist in the schema of DFTRDBCOL. The result is in the job log and in the table.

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

dcl-proc spike;
  dcl-pi *n extpgm('NXSPIKE') end-pi;

  dcl-s committed int(10);
  dcl-s rolledBack int(10);

  exec sql delete from NXSPIKE where step_no > 0;
  if sqlcode < 0;
    say('FAILED: delete, SQL ' + %char(sqlcode));
    return;
  endif;
  exec sql insert into NXSPIKE (step_no, amount) values (1, 250000.00);
  if sqlcode < 0;
    say('FAILED: first insert, SQL ' + %char(sqlcode));
    return;
  endif;
  exec sql commit;
  if sqlcode < 0;
    say('FAILED: commit, SQL ' + %char(sqlcode));
    return;
  endif;

  exec sql insert into NXSPIKE (step_no, amount) values (2, 1.00);
  if sqlcode < 0;
    say('FAILED: second insert, SQL ' + %char(sqlcode));
    return;
  endif;
  exec sql rollback;
  if sqlcode < 0;
    say('FAILED: rollback, SQL ' + %char(sqlcode));
    return;
  endif;

  exec sql
    select coalesce(sum(case step_no when 1 then 1 else 0 end), 0),
           coalesce(sum(case step_no when 2 then 1 else 0 end), 0)
      into :committed, :rolledBack
      from NXSPIKE;
  if sqlcode < 0;
    say('FAILED: count, SQL ' + %char(sqlcode));
    return;
  endif;
  exec sql commit;
  if sqlcode < 0;
    say('FAILED: last commit, SQL ' + %char(sqlcode));
    return;
  endif;

  if committed = 1 and rolledBack = 0;
    say('PASSED: one row committed, one row rolled back');
  else;
    say('FAILED: committed ' + %char(committed) + ', rolled back row found '
        + %char(rolledBack));
  endif;
end-proc;

dcl-proc say;
  dcl-pi *n;
    text varchar(80) const;
  end-pi;

  dcl-s messageKey char(4);
  dcl-ds errorCode qualified;
    provided  int(10) inz(8);
    available int(10) inz(0);
  end-ds;

  sendProgramMessage('CPF9898': 'QCPFMSG   *LIBL     ': 'NXSPIKE ' + text: %len(text) + 8
                     : '*INFO': '*': 1: messageKey: errorCode);
end-proc;
