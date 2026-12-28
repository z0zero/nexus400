**free
ctl-opt nomain
        datfmt(*iso)
        decedit('0.')
        reqprexp(*require)
        option(*srcstmt: *nodebugio)
        text('Nexus400 risk flags');

/include 'qrpgleref/nxcore.rpgleinc'

dcl-ds assessment_t qualified template inz;
  journalNo   int(20);
  accountNo   varchar(12);
  cifNo       varchar(10);
  amount      packed(19: 2);
  reactivated ind;
  highRisk    ind;
end-ds;

// Totals over journals of other jobs read the committed version, because a wait here would hold
// the account locks for longer.
exec sql set option commit = *cs, naming = *sql, datfmt = *iso, closqlcsr = *endactgrp,
                    conacc = *curcmt;

dcl-proc nxAssessRisk export;
  dcl-pi *n ind;
    ctx       likeds(ctx_t) const;
    draft     likeds(draft_t) const;
    journalNo int(20) const;
    res       likeds(result_t);
  end-pi;

  if draft.lines(1).currency <> NX_IDR;
    return *on;
  endif;
  if draft.txnCode = 'DEP' or draft.txnCode = 'WDL';
    if not assessCash(ctx: draft: journalNo: res);
      return *off;
    endif;
  endif;
  return assessDebits(ctx: draft: journalNo: res);
end-proc;

dcl-proc assessCash;
  dcl-pi *n ind;
    ctx       likeds(ctx_t) const;
    draft     likeds(draft_t) const;
    journalNo int(20) const;
    res       likeds(result_t);
  end-pi;

  dcl-ds item likeds(assessment_t) inz(*likeds);
  dcl-s threshold like(money_t);
  dcl-s total like(money_t);
  dcl-s largest like(money_t);

  threshold = %dech(nxParameterNumber('risk.largeCash.idr': res): 19: 2);
  if res.errorSymbol <> '' or res.retry;
    return *off;
  endif;

  item.journalNo = journalNo;
  exec sql
    select a.account_no, a.cif_no, l.amount
      into :item.accountNo, :item.cifNo, :item.amount
      from JOURNAL_LINE l
      join ACCOUNT a on a.account_no = l.account_no
     where l.journal_no = :journalNo
     fetch first 1 row only;
  if not nxSqlOk(sqlstate: sqlcode: 'read cash journal': res);
    return *off;
  endif;
  if sqlcode = 100;
    nxFail(res: NXE_INTERNAL_ERROR: '': 'The cash journal has no account line.');
    return *off;
  endif;

  if item.amount >= threshold;
    return addFlag(ctx: 'R01_LARGE_CASH': 'Cash at or above the reporting threshold.': item: res);
  endif;

  // Two tills can serve one customer at the same time. The lock makes the second see the first.
  exec sql
    select cif_no
      into :item.cifNo
      from CUSTOMER
     where cif_no = :item.cifNo
      with rs use and keep exclusive locks;
  if not nxSqlOk(sqlstate: sqlcode: 'lock customer': res);
    return *off;
  endif;
  if sqlcode = 100;
    nxFail(res: NXE_INTERNAL_ERROR: '': 'The customer is missing.');
    return *off;
  endif;

  exec sql
    select coalesce(sum(l.amount), 0), coalesce(max(l.amount), 0)
      into :total, :largest
      from JOURNAL j
      join JOURNAL_LINE l on l.journal_no = j.journal_no
      join ACCOUNT a on a.account_no = l.account_no
     where j.business_date = :ctx.businessDate
       and j.txn_code = :draft.txnCode
       and j.currency = 'IDR'
       and a.cif_no = :item.cifNo;
  if not nxSqlOk(sqlstate: sqlcode: 'sum cash of customer': res);
    return *off;
  endif;
  if total >= threshold and largest < threshold;
    return addFlag(ctx: 'R02_STRUCTURING':
                   'Smaller cash amounts reach the threshold together.': item: res);
  endif;
  return *on;
end-proc;

dcl-proc assessDebits;
  dcl-pi *n ind;
    ctx       likeds(ctx_t) const;
    draft     likeds(draft_t) const;
    journalNo int(20) const;
    res       likeds(result_t);
  end-pi;

  dcl-ds item likeds(assessment_t) inz(*likeds);
  dcl-ds debits likeds(assessment_t) dim(10) inz(*likeds);
  dcl-s accountNo varchar(12);
  dcl-s cifNo varchar(10);
  dcl-s amount like(money_t);
  dcl-s reactivated int(10);
  dcl-s highRisk int(10);
  dcl-s count int(10);
  dcl-s index int(10);
  dcl-s velocity int(10);
  dcl-s velocityLimit int(10);
  dcl-s reactivatedLimit like(money_t);
  dcl-s highRiskLimit like(money_t);
  dcl-s raised ind dim(3);

  exec sql declare debitCursor cursor for
    select a.account_no, a.cif_no, sum(l.amount),
           max(case when a.reactivated_on = date(:ctx.businessDate) then 1 else 0 end),
           max(case when u.risk_rating = 'HIGH' then 1 else 0 end)
      from JOURNAL_LINE l
      join ACCOUNT a on a.account_no = l.account_no
      join PRODUCT p on p.code = a.product_code
      join CUSTOMER u on u.cif_no = a.cif_no
      join TXN_CODE t on t.code = :draft.txnCode
     where l.journal_no = :journalNo
       and l.dr_cr = 'D'
       and p.kind in ('SAVINGS', 'GIRO')
       and t.customer_initiated = 'Y'
     group by a.account_no, a.cif_no
     order by a.account_no;
  exec sql open debitCursor;
  if not nxSqlOk(sqlstate: sqlcode: 'open debits': res);
    return *off;
  endif;
  dow count < %elem(debits);
    exec sql
      fetch next from debitCursor
       into :accountNo, :cifNo, :amount, :reactivated, :highRisk;
    if sqlcode <> 0;
      leave;
    endif;
    count += 1;
    debits(count).journalNo = journalNo;
    debits(count).accountNo = accountNo;
    debits(count).cifNo = cifNo;
    debits(count).amount = amount;
    debits(count).reactivated = (reactivated = 1);
    debits(count).highRisk = (highRisk = 1);
  enddo;
  if not nxSqlOk(sqlstate: sqlcode: 'fetch debits': res);
    return *off;
  endif;
  exec sql close debitCursor;
  if count = 0;
    return *on;
  endif;

  velocityLimit = %int(nxParameterNumber('risk.velocity.count': res));
  reactivatedLimit = %dech(nxParameterNumber('risk.reactivated.idr': res): 19: 2);
  highRiskLimit = %dech(nxParameterNumber('risk.highRiskCif.idr': res): 19: 2);
  if res.errorSymbol <> '' or res.retry;
    return *off;
  endif;

  for index = 1 to count;
    item = debits(index);
    exec sql
      select count(distinct j.journal_no)
        into :velocity
        from JOURNAL j
        join JOURNAL_LINE l on l.journal_no = j.journal_no
        join TXN_CODE t on t.code = j.txn_code
       where l.account_no = :item.accountNo
         and l.dr_cr = 'D'
         and j.business_date = :ctx.businessDate
         and j.currency = 'IDR'
         and t.customer_initiated = 'Y';
    if not nxSqlOk(sqlstate: sqlcode: 'count debits': res);
      return *off;
    endif;

    // At most one flag per rule and journal, also when a journal debits two accounts.
    if velocity >= velocityLimit and not raised(1);
      raised(1) = *on;
      if not addFlag(ctx: 'R03_VELOCITY': 'Many debits on one business date.': item: res);
        return *off;
      endif;
    endif;
    if item.reactivated and item.amount >= reactivatedLimit and not raised(2);
      raised(2) = *on;
      if not addFlag(ctx: 'R04_REACTIVATED': 'Large debit on the day of reactivation.': item: res);
        return *off;
      endif;
    endif;
    if item.highRisk and item.amount >= highRiskLimit and not raised(3);
      raised(3) = *on;
      if not addFlag(ctx: 'R05_HIGH_RISK_CIF': 'Large debit of a high-risk customer.': item: res);
        return *off;
      endif;
    endif;
  endfor;
  return *on;
end-proc;

dcl-proc addFlag;
  dcl-pi *n ind;
    ctx      likeds(ctx_t) const;
    ruleCode varchar(20) const;
    detail   varchar(200) const;
    item     likeds(assessment_t) const;
    res      likeds(result_t);
  end-pi;

  dcl-s flagId like(id_t);
  dcl-s createdAt timestamp;

  flagId = nxNextId('RF': res);
  if flagId = '';
    return *off;
  endif;
  createdAt = nxNow();
  exec sql
    insert into RISK_FLAG
           (flag_id, rule_code, journal_no, account_no, cif_no, amount, business_date, detail,
            created_at)
    values (:flagId, :ruleCode, :item.journalNo, :item.accountNo, :item.cifNo, :item.amount,
            :ctx.businessDate, :detail, :createdAt);
  if not nxSqlOk(sqlstate: sqlcode: 'insert risk flag': res);
    return *off;
  endif;
  if res.riskFlags <> '';
    res.riskFlags += ',';
  endif;
  res.riskFlags += '"' + flagId + '"';
  return *on;
end-proc;
