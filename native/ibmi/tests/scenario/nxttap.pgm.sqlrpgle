**free
ctl-opt main(nxTestReport)
        datfmt(*iso)
        decedit('0.')
        reqprexp(*require)
        option(*srcstmt: *nodebugio)
        text('Nexus400 test report');

dcl-f qsysprt printer(132) usropn;

/include 'tests/scenario/nxtest.rpgleinc'
/include 'qrpgleref/nxcore.rpgleinc'

exec sql set option commit = *cs, naming = *sql, datfmt = *iso, closqlcsr = *endactgrp;

// Prints the report in the format of the Test Anything Protocol, version 13.
dcl-proc nxTestReport;
  dcl-pi *n;
    complete char(1) const;
  end-pi;

  dcl-ds line qualified;
    passed char(1);
    text   varchar(120);
  end-ds;
  dcl-s tests int(10);
  dcl-s failures int(10);
  dcl-s broken ind;

  open qsysprt;
  printLine('TAP version 13');
  exec sql declare reportCursor cursor for
    select coalesce(passed, ''), line_text
      from TEST_REPORT
     order by line_no;
  exec sql open reportCursor;
  dow sqlcode >= 0;
    exec sql fetch next from reportCursor into :line;
    if not nxRowRead(sqlcode);
      leave;
    endif;
    select;
      when line.passed = 'Y';
        tests += 1;
        printLine('ok ' + %char(tests) + ' - ' + line.text);
      when line.passed = 'N';
        tests += 1;
        failures += 1;
        printLine('not ok ' + %char(tests) + ' - ' + line.text);
      other;
        printLine('# ' + line.text);
    endsl;
  enddo;
  broken = (sqlcode < 0);
  exec sql close reportCursor;
  if broken;
    printLine('Bail out! The report could not be read');
  elseif complete <> 'Y';
    printLine('Bail out! The tests ended early, see the job log');
  endif;
  printLine('1..' + %char(tests));
  close qsysprt;

  if broken or complete <> 'Y' or failures > 0 or tests = 0;
    tstFail(%char(failures) + ' of ' + %char(tests) + ' tests failed, see the report');
  endif;
end-proc;

dcl-proc printLine;
  dcl-pi *n;
    text varchar(132) const;
  end-pi;

  dcl-ds outputLine len(132) qualified;
    text char(132);
  end-ds;

  outputLine.text = text;
  write qsysprt outputLine;
end-proc;
