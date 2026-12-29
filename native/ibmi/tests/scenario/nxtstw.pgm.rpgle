**free
ctl-opt main(nxTestWorker)
        datfmt(*iso)
        decedit('0.')
        reqprexp(*require)
        option(*srcstmt: *nodebugio)
        text('Nexus400 test worker');

/include 'tests/scenario/nxtest.rpgleinc'
/include 'qrpgleref/nxcore.rpgleinc'

dcl-proc nxTestWorker;
  dcl-pi *n;
    scenario char(6) const;
    stepNo   char(4) const;
    worker   char(3) const;
    workers  char(3) const;
    reportTo char(10) const;
  end-pi;

  // NXTFAN holds the lock until all workers have reported, so that they send at the same time.
  if reportTo <> ''
     and not nxRunCommand('SNDMSG MSG(''Ready'') TOMSGQ(*LIBL/' + %trimr(reportTo) + ')')
     or not nxRunCommand('ALCOBJ OBJ((*LIBL/NXTSTGO *DTAARA *SHRRD)) WAIT(300)')
     or not nxRunCommand('DLCOBJ OBJ((*LIBL/NXTSTGO *DTAARA *SHRRD))');
    tstFail('The start signal did not come');
  endif;
  tstRunStep(scenario: %int(stepNo): %int(worker): %int(workers));
end-proc;
