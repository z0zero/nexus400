**free
ctl-opt main(nxShowDueBatch)
        datfmt(*iso)
        decedit('0.')
        reqprexp(*require)
        option(*srcstmt: *nodebugio)
        text('Nexus400 next batch');

/include 'qrpgleref/nxbatch.rpgleinc'
/define NXBDUE_ITSELF
/include 'qrpgleref/nxbchpgm.rpgleinc'

// Tells CL which batch comes next. The rule itself is in NXBATCH.
dcl-proc nxShowDueBatch;
  dcl-pi *n;
    kind         char(3);
    businessDate char(10);
    state        char(9);
  end-pi;

  dcl-ds due likeds(dueBatch_t) inz(*likeds);
  dcl-ds res likeds(result_t) inz(*likeds);

  clear kind;
  clear businessDate;
  clear state;
  monitor;
    if nxNextBatch(due: res);
      kind = due.kind;
      businessDate = %char(due.businessDate: *iso);
      state = 'NEW';
      if due.status <> '';
        state = due.status;
      endif;
    endif;
  on-error *all;
    nxLog('Unexpected status ' + %char(%status()) + ' while looking for the next batch');
  endmon;
  // The reads above opened a transaction of this activation group.
  nxRollback();
end-proc;
