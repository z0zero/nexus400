**free
ctl-opt nomain
        datfmt(*iso)
        decedit('0.')
        reqprexp(*require)
        option(*srcstmt: *nodebugio)
        text('Nexus400 daily accruals');

/include 'qrpgleref/nxbchint.rpgleinc'

// The catalogue has two savings products and one giro product.
dcl-c MAX_PRODUCTS 50;

dcl-ds productRate_t qualified template inz;
  productCode varchar(10);
  tierCount   int(10);
  tiers       likeds(nxrTier_t) dim(NXR_MAX_TIERS);
end-ds;

dcl-ds rateBook_t qualified template inz;
  count   int(10);
  product likeds(productRate_t) dim(MAX_PRODUCTS);
end-ds;

// One account on its way through an accrual step. total is the unrounded interest that is owed
// after the step, posted is the part of it that the ledger already shows.
dcl-ds accruing_t qualified template inz;
  branchCode   varchar(3);
  currency     varchar(3);
  accountNo    varchar(12);
  productCode  varchar(10);
  balance      packed(19: 2);
  rate         packed(9: 6);
  startDate    date(*iso);
  maturityDate date(*iso);
  days         int(10);
  accrued      packed(19: 6);
  total        packed(19: 6);
  posted       packed(19: 2);
end-ds;

// The branch and currency of one transaction with the sum of its changes.
dcl-ds group_t qualified template inz;
  branchCode varchar(3);
  currency   varchar(3);
  delta      packed(19: 2);
end-ds;

exec sql set option commit = *cs, naming = *sql, datfmt = *iso, closqlcsr = *endactgrp;

// The total grows by the interest of each day and is rounded only for the ledger, so fractions
// carry over to the next day instead of getting lost.
dcl-proc nxSavingsAccrual export;
  dcl-pi *n ind;
    ctx   likeds(ctx_t) const;
    run   likeds(run_t) const;
    tally likeds(tally_t);
    res   likeds(result_t);
  end-pi;

  dcl-ds book likeds(rateBook_t);
  dcl-ds item likeds(accruing_t) inz(*likeds);
  dcl-ds group likeds(group_t) inz(*likeds);

  if not loadRates(book: res);
    return *off;
  endif;
  exec sql declare savingsCursor cursor for
    select a.branch_code, a.currency, a.account_no, a.product_code, a.ledger_balance,
           a.accrued_interest, a.accrued_posted
      from ACCOUNT a
      join PRODUCT p on p.code = a.product_code
     where p.kind in ('SAVINGS', 'GIRO')
       and a.status <> 'CLOSED'
       and a.ledger_balance > 0
       and not exists (select 1
                         from INTEREST_ACCRUAL i
                        where i.account_no = a.account_no
                          and i.accrual_date = :run.businessDate)
     order by a.branch_code, a.currency, a.account_no
     for read only;
  exec sql open savingsCursor;
  if not nxSqlOk(sqlstate: sqlcode: 'open savings': res);
    return *off;
  endif;
  item.days = nxDaysBetween(run.businessDate: run.nextDate);
  dow *on;
    exec sql
      fetch next from savingsCursor
       into :item.branchCode, :item.currency, :item.accountNo, :item.productCode, :item.balance,
            :item.total, :item.posted;
    if sqlcode < 0 or sqlcode = 100;
      leave;
    endif;
    if startsNextGroup(item: group: tally);
      leave;
    endif;
    item.rate = rateOf(book: item);
    item.accrued = nxSimpleInterest(item.balance: item.rate: item.days);
    item.total += item.accrued;
    if not storeAccrual(run: item: group: tally: res);
      return *off;
    endif;
  enddo;
  if not nxSqlOk(sqlstate: sqlcode: 'fetch savings': res);
    return *off;
  endif;
  exec sql close savingsCursor;
  return postGroup(ctx: run: 'ACS': NX_GL_SAVING_INTEREST: group: tally: res);
end-proc;

// The total is always computed from the start of the term, so its rounding never drifts.
dcl-proc nxDepositAccrual export;
  dcl-pi *n ind;
    ctx   likeds(ctx_t) const;
    run   likeds(run_t) const;
    tally likeds(tally_t);
    res   likeds(result_t);
  end-pi;

  dcl-ds item likeds(accruing_t) inz(*likeds);
  dcl-ds group likeds(group_t) inz(*likeds);

  exec sql declare depositCursor cursor for
    select a.branch_code, a.currency, a.account_no, d.principal, d.rate, d.start_date,
           d.maturity_date, a.accrued_posted
      from TERM_DEPOSIT d
      join ACCOUNT a on a.account_no = d.account_no
     where d.status = 'ACTIVE'
       and not exists (select 1
                         from INTEREST_ACCRUAL i
                        where i.account_no = d.account_no
                          and i.accrual_date = :run.businessDate)
     order by a.branch_code, a.currency, a.account_no
     for read only;
  exec sql open depositCursor;
  if not nxSqlOk(sqlstate: sqlcode: 'open deposits': res);
    return *off;
  endif;
  dow *on;
    exec sql
      fetch next from depositCursor
       into :item.branchCode, :item.currency, :item.accountNo, :item.balance, :item.rate,
            :item.startDate, :item.maturityDate, :item.posted;
    if sqlcode < 0 or sqlcode = 100;
      leave;
    endif;
    if startsNextGroup(item: group: tally);
      leave;
    endif;
    item.days = nxDaysBetween(item.startDate: item.maturityDate);
    if run.nextDate < item.maturityDate;
      item.days = nxDaysBetween(item.startDate: run.nextDate);
    endif;
    item.accrued = nxTermAccrual(item.balance: item.rate: item.startDate: item.maturityDate
                                 : run.nextDate);
    item.total = item.accrued;
    if not storeAccrual(run: item: group: tally: res);
      return *off;
    endif;
  enddo;
  if not nxSqlOk(sqlstate: sqlcode: 'fetch deposits': res);
    return *off;
  endif;
  exec sql close depositCursor;
  return postGroup(ctx: run: 'ACT': NX_GL_TERM_INTEREST: group: tally: res);
end-proc;

// The first account opens the group. The first account of another group ends the transaction.
dcl-proc startsNextGroup;
  dcl-pi *n ind;
    item  likeds(accruing_t) const;
    group likeds(group_t);
    tally likeds(tally_t);
  end-pi;

  if tally.items = 0;
    group.branchCode = item.branchCode;
    group.currency = item.currency;
  endif;
  tally.more = (item.branchCode <> group.branchCode or item.currency <> group.currency);
  return tally.more;
end-proc;

dcl-proc storeAccrual;
  dcl-pi *n ind;
    run   likeds(run_t) const;
    item  likeds(accruing_t) const;
    group likeds(group_t);
    tally likeds(tally_t);
    res   likeds(result_t);
  end-pi;

  dcl-s delta like(money_t);

  delta = nxPostedDelta(item.total: item.posted: nxPostingScale(item.currency));
  exec sql
    insert into INTEREST_ACCRUAL
           (account_no, accrual_date, elapsed_days, balance, rate, accrued, posted_delta)
    values (:item.accountNo, :run.businessDate, :item.days, :item.balance, :item.rate,
            :item.accrued, :delta);
  if not nxSqlOk(sqlstate: sqlcode: 'insert accrual': res);
    return *off;
  endif;
  exec sql
    update ACCOUNT
       set accrued_interest = :item.total,
           accrued_posted = accrued_posted + :delta
     where account_no = :item.accountNo;
  if not nxSqlOk(sqlstate: sqlcode: 'update accrual': res);
    return *off;
  endif;
  group.delta += delta;
  tally.items += 1;
  return *on;
end-proc;

// One journal for the whole group. The interest of a deposit shrinks when the sandbox has moved
// the business day back behind the accruals of the seed. The surplus then returns to expense.
dcl-proc postGroup;
  dcl-pi *n ind;
    ctx       likeds(ctx_t) const;
    run       likeds(run_t) const;
    txnCode   varchar(3) const;
    expenseGl varchar(4) const;
    group     likeds(group_t) const;
    tally     likeds(tally_t);
    res       likeds(result_t);
  end-pi;

  dcl-ds draft likeds(draft_t);
  dcl-s journalNo int(20);

  if tally.items = 0;
    return *on;
  endif;
  nxDraftOpen(draft: txnCode: NX_CENTRAL: '');
  if group.delta >= 0;
    nxDraftGl(draft: group.branchCode: expenseGl: group.currency: NX_DEBIT: group.delta);
    nxDraftGl(draft: group.branchCode: NX_GL_PAYABLE: group.currency: NX_CREDIT: group.delta);
  else;
    nxDraftGl(draft: group.branchCode: NX_GL_PAYABLE: group.currency: NX_DEBIT: - group.delta);
    nxDraftGl(draft: group.branchCode: expenseGl: group.currency: NX_CREDIT: - group.delta);
  endif;
  journalNo = nxPost(ctx: draft: res);
  if res.errorSymbol <> '' or res.retry;
    return *off;
  endif;
  if journalNo = 0;
    return *on;
  endif;
  tally.journals = 1;
  exec sql
    update INTEREST_ACCRUAL i
       set journal_no = :journalNo
     where i.accrual_date = :run.businessDate
       and exists (select 1
                     from ACCOUNT a
                     join PRODUCT p on p.code = a.product_code
                    where a.account_no = i.account_no
                      and a.branch_code = :group.branchCode
                      and a.currency = :group.currency
                      and case p.kind when 'TERM_DEPOSIT' then 'ACT' else 'ACS' end = :txnCode);
  return nxSqlOk(sqlstate: sqlcode: 'link accruals': res);
end-proc;

dcl-proc loadRates;
  dcl-pi *n ind;
    book likeds(rateBook_t);
    res  likeds(result_t);
  end-pi;

  dcl-ds tier likeds(nxrTier_t) inz;
  dcl-ds entry likeds(productRate_t) inz(*likeds);
  dcl-s productCode varchar(10);

  clear book;
  exec sql declare tierCursor cursor for
    select product_code, min_balance, rate
      from PRODUCT_RATE_TIER
     order by product_code, min_balance
     for read only;
  exec sql open tierCursor;
  if not nxSqlOk(sqlstate: sqlcode: 'open rate tiers': res);
    return *off;
  endif;
  dow *on;
    exec sql fetch next from tierCursor into :productCode, :tier.minBalance, :tier.rate;
    if sqlcode < 0 or sqlcode = 100;
      leave;
    endif;
    if productCode <> entry.productCode;
      clear entry;
      entry.productCode = productCode;
      book.count += 1;
    endif;
    // An index beyond the arrays ends the step with an error, which is better than a wrong rate.
    entry.tierCount += 1;
    entry.tiers(entry.tierCount) = tier;
    book.product(book.count) = entry;
  enddo;
  if not nxSqlOk(sqlstate: sqlcode: 'fetch rate tiers': res);
    return *off;
  endif;
  exec sql close tierCursor;
  return nxSqlOk(sqlstate: sqlcode: 'close rate tiers': res);
end-proc;

dcl-proc rateOf;
  dcl-pi *n like(rate_t);
    book likeds(rateBook_t) const;
    item likeds(accruing_t) const;
  end-pi;

  dcl-ds entry likeds(productRate_t);
  dcl-s index int(10);

  for index = 1 to book.count;
    entry = book.product(index);
    if entry.productCode = item.productCode;
      return nxSelectRate(item.balance: entry.tiers: entry.tierCount);
    endif;
  endfor;
  return 0;
end-proc;
