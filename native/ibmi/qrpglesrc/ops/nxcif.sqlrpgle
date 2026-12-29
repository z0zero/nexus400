**free
ctl-opt nomain
        datfmt(*iso)
        decedit('0.')
        reqprexp(*require)
        option(*srcstmt: *nodebugio)
        text('Nexus400 customer files');

/include 'qrpgleref/nxops.rpgleinc'

// *curcmt: CIF_UPDATE reads the accounts of a customer while it holds the customer row. Postings
// lock in the other direction, account first and then customer, so waiting for an account here
// could deadlock. The committed version is enough: an account is opened only under the customer
// lock, and a closing that is not committed yet still counts as open. Without a committed version
// in reach Db2 for i waits, and NXCMD repeats the command if that ends in a deadlock.
exec sql set option commit = *cs, naming = *sql, datfmt = *iso, closqlcsr = *endactgrp,
                    conacc = *curcmt;

dcl-proc nxCifCreate export;
  dcl-pi *n;
    ctx     likeds(ctx_t);
    payload likeds(payload_t) const;
    res     likeds(result_t);
  end-pi;

  dcl-s name like(text_t);
  dcl-s email like(text_t);
  dcl-s phone like(text_t);
  dcl-s customerType varchar(10);
  dcl-s riskRating varchar(6);
  dcl-s number int(20);
  dcl-s cifNo varchar(10);

  if nxRef(payload: 'branch') <> ctx.branchCode;
    nxFail(res: NXE_BRANCH_SCOPE: 'branch');
    return;
  endif;
  if not nxAuthoriseService(ctx: payload: 'New customer file in branch ' + ctx.branchCode: res);
    return;
  endif;

  number = nxNextSeries('CIF' + ctx.branchCode: res);
  if number = 0;
    return;
  endif;
  cifNo = ctx.branchCode + %editc(%dec(number: 7: 0): 'X');
  name = nxText(payload: 'name');
  email = nxText(payload: 'email');
  phone = nxText(payload: 'phone');
  customerType = nxRef(payload: 'type');
  riskRating = nxRef(payload: 'riskRating');
  exec sql
    insert into CUSTOMER
           (cif_no, branch_code, name, customer_type, risk_rating, email, phone, opened_on)
    values (:cifNo, :ctx.branchCode, :name, :customerType, :riskRating, nullif(:email, ''),
            nullif(:phone, ''), :ctx.businessDate);
  if nxSqlOk(sqlstate: sqlcode: 'insert customer': res);
    res.status = NX_COMPLETED;
    nxAddDetail(res: 'cifNo': cifNo);
  endif;
end-proc;

dcl-proc nxCifUpdate export;
  dcl-pi *n;
    ctx     likeds(ctx_t);
    payload likeds(payload_t) const;
    res     likeds(result_t);
  end-pi;

  dcl-s cifNo like(ref_t);
  dcl-s name like(text_t);
  dcl-s email like(text_t);
  dcl-s phone like(text_t);
  dcl-s riskRating varchar(6);
  dcl-s status varchar(8);

  cifNo = nxRef(payload: 'cifNo');
  status = nxRef(payload: 'status');
  if not nxLockCustomer(cifNo: 'cifNo': res)
     or not checkOwnBranch(ctx: cifNo: res)
     or (status = 'INACTIVE' and not checkNoAccounts(cifNo: res))
     or not nxAuthoriseService(ctx: payload: 'Change of customer file ' + cifNo: res);
    return;
  endif;

  name = nxText(payload: 'name');
  email = nxText(payload: 'email');
  phone = nxText(payload: 'phone');
  riskRating = nxRef(payload: 'riskRating');
  // The gate drops blank fields, so an empty value here means that the field was not sent.
  exec sql
    update CUSTOMER
       set name = coalesce(nullif(:name, ''), name),
           email = coalesce(nullif(:email, ''), email),
           phone = coalesce(nullif(:phone, ''), phone),
           risk_rating = coalesce(nullif(:riskRating, ''), risk_rating),
           status = coalesce(nullif(:status, ''), status)
     where cif_no = :cifNo;
  if nxSqlOk(sqlstate: sqlcode: 'update customer': res);
    res.status = NX_COMPLETED;
    nxAddDetail(res: 'cifNo': cifNo);
  endif;
end-proc;

// A customer file belongs to its branch, also for a user with access to the whole bank.
dcl-proc checkOwnBranch;
  dcl-pi *n ind;
    ctx   likeds(ctx_t) const;
    cifNo like(ref_t) const;
    res   likeds(result_t);
  end-pi;

  dcl-s branchCode varchar(3);

  exec sql
    select branch_code
      into :branchCode
      from CUSTOMER
     where cif_no = :cifNo;
  if not nxSqlOk(sqlstate: sqlcode: 'read customer branch': res);
    return *off;
  endif;
  if sqlcode = 100 or branchCode <> ctx.branchCode;
    nxFail(res: NXE_BRANCH_SCOPE: 'cifNo');
    return *off;
  endif;
  return *on;
end-proc;

dcl-proc checkNoAccounts;
  dcl-pi *n ind;
    cifNo like(ref_t) const;
    res   likeds(result_t);
  end-pi;

  dcl-s openCount int(10);

  // The status is counted, not searched for. Db2 for i passes over a row whose uncommitted change
  // takes it out of the search, and that closing may still be rolled back.
  exec sql
    select coalesce(sum(case when status = 'CLOSED' then 0 else 1 end), 0)
      into :openCount
      from ACCOUNT
     where cif_no = :cifNo;
  if not nxSqlOk(sqlstate: sqlcode: 'count open accounts': res);
    return *off;
  endif;
  if openCount > 0;
    nxFail(res: NXE_CUSTOMER_HAS_ACCOUNTS: 'status');
    return *off;
  endif;
  return *on;
end-proc;
