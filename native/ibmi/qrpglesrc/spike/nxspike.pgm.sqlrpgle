**free
ctl-opt main(spike)
        datfmt(*iso)
        reqprexp(*no)
        option(*srcstmt: *nodebugio)
        text('Nexus400 toolchain proof');

// The first program to compile and run on a real system. It proves the compiler, the SQL
// precompiler, a journaled table, commit and rollback, and nothing about Nexus400. Table NXSPIKE
// must exist in the schema of DFTRDBCOL. The caller gets a completion message or an escape message.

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

dcl-proc spike;
  dcl-pi *n extpgm('NXSPIKE') end-pi;

  dcl-s committed int(10);
  dcl-s rolledBack int(10);

  exec sql delete from NXSPIKE where step_no > 0;
  if sqlcode < 0;
    stop('delete': sqlcode);
  endif;
  exec sql insert into NXSPIKE (step_no, amount) values (1, 250000.00);
  if sqlcode < 0;
    stop('first insert': sqlcode);
  endif;
  exec sql commit;
  if sqlcode < 0;
    stop('commit': sqlcode);
  endif;

  exec sql insert into NXSPIKE (step_no, amount) values (2, 1.00);
  if sqlcode < 0;
    stop('second insert': sqlcode);
  endif;
  exec sql rollback;
  if sqlcode < 0;
    stop('rollback': sqlcode);
  endif;

  exec sql
    select coalesce(sum(case step_no when 1 then 1 else 0 end), 0),
           coalesce(sum(case step_no when 2 then 1 else 0 end), 0)
      into :committed, :rolledBack
      from NXSPIKE;
  if sqlcode < 0;
    stop('count': sqlcode);
  endif;
  exec sql commit;
  if sqlcode < 0;
    stop('last commit': sqlcode);
  endif;

  if committed <> 1;
    stop('commit check, rows found': committed);
  endif;
  if rolledBack <> 0;
    stop('rollback check, rows found': rolledBack);
  endif;
  send('*COMP': 'NXSPIKE passed: one row committed, one row rolled back');
end-proc;

// Does not return: the escape message ends the program.
dcl-proc stop;
  dcl-pi *n;
    step  varchar(40) const;
    value int(10) const;
  end-pi;

  exec sql rollback;
  if sqlcode < 0;
    send('*DIAG': 'NXSPIKE could not roll back, SQL ' + %char(sqlcode));
  endif;
  send('*ESCAPE': 'NXSPIKE failed: ' + step + ' ' + %char(value));
end-proc;

dcl-proc send;
  dcl-pi *n;
    messageType char(10) const;
    text        varchar(90) const;
  end-pi;

  dcl-s messageKey char(4);
  // Length zero lets an error of the API reach the caller as an escape message.
  dcl-ds errorCode qualified;
    provided  int(10) inz(0);
    available int(10) inz(0);
  end-ds;

  // Counter 1 from the program boundary is the caller of this program.
  sendProgramMessage('CPF9898': 'QCPFMSG   *LIBL     ': text: %len(text): messageType
                     : '*PGMBDY': 1: messageKey: errorCode);
end-proc;
