**free
ctl-opt nomain
        datfmt(*iso)
        decedit('0.')
        reqprexp(*require)
        option(*srcstmt: *nodebugio)
        text('Nexus400 batch controller');

/include 'qrpgleref/nxbatch.rpgleinc'

// Placeholder of the batch controller. Its service program exists so that the gate binds to the
// final interface.
dcl-proc nxBatchRun export;
  dcl-pi *n;
    ctx     likeds(ctx_t);
    payload likeds(payload_t) const;
    res     likeds(result_t);
  end-pi;

  nxFail(res: NXE_NATIVE_OPERATION_UNSUPPORTED);
end-proc;
