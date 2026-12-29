**free
ctl-opt nomain
        datfmt(*iso)
        decedit('0.')
        reqprexp(*require)
        option(*srcstmt: *nodebugio)
        text('Nexus400 channel limits and fees');

/include 'qrpgleref/nxcore.rpgleinc'

exec sql set option commit = *cs, naming = *sql, datfmt = *iso, closqlcsr = *endactgrp;

dcl-proc nxCheckLimits export;
  dcl-pi *n ind;
    ctx     likeds(ctx_t) const;
    account likeds(account_t) const;
    amount  like(money_t) const;
    field   varchar(40) const;
    res     likeds(result_t);
  end-pi;

  dcl-s perTransaction like(money_t);
  dcl-s daily like(money_t);
  dcl-s used like(money_t);

  // The exact operation sorts before the general rule '*'.
  exec sql
    select per_transaction, daily_amount
      into :perTransaction, :daily
      from CHANNEL_LIMIT
     where channel = :ctx.channel
       and currency = :account.currency
       and operation in (:ctx.operation, '*')
     order by case operation when '*' then 1 else 0 end
     fetch first 1 row only;
  if not nxSqlOk(sqlstate: sqlcode: 'read channel limit': res);
    return *off;
  endif;
  if sqlcode = 100;
    // Customer channels are closed for a currency until somebody sets a limit for it.
    if ctx.channel = 'WEB' or ctx.channel = 'MOBILE' or ctx.channel = 'ATM';
      nxFail(res: NXE_LIMIT_TXN_EXCEEDED: field);
      return *off;
    endif;
    return *on;
  endif;
  if amount > perTransaction;
    nxFail(res: NXE_LIMIT_TXN_EXCEEDED: field);
    return *off;
  endif;

  exec sql
    select amount
      into :used
      from CHANNEL_USAGE
     where account_no = :account.accountNo
       and channel = :ctx.channel
       and business_date = :ctx.businessDate;
  if not nxSqlOk(sqlstate: sqlcode: 'read channel usage': res);
    return *off;
  endif;
  if sqlcode = 100;
    used = 0;
  endif;
  if used + amount > daily;
    nxFail(res: NXE_LIMIT_DAILY_EXCEEDED: field);
    return *off;
  endif;
  return *on;
end-proc;

dcl-proc nxUseLimit export;
  dcl-pi *n ind;
    ctx     likeds(ctx_t) const;
    account likeds(account_t) const;
    amount  like(money_t) const;
    res     likeds(result_t);
  end-pi;

  // The account lock serialises writers of this row, so update and insert cannot race.
  exec sql
    update CHANNEL_USAGE
       set amount = amount + :amount
     where account_no = :account.accountNo
       and channel = :ctx.channel
       and business_date = :ctx.businessDate;
  if not nxSqlOk(sqlstate: sqlcode: 'update channel usage': res);
    return *off;
  endif;
  if sqlcode = 100;
    exec sql
      insert into CHANNEL_USAGE (account_no, channel, business_date, amount)
      values (:account.accountNo, :ctx.channel, :ctx.businessDate, :amount);
    return nxSqlOk(sqlstate: sqlcode: 'insert channel usage': res);
  endif;
  return *on;
end-proc;

dcl-proc nxFee export;
  dcl-pi *n like(money_t);
    feeCode  varchar(24) const;
    currency varchar(3) const;
    res      likeds(result_t);
  end-pi;

  dcl-s amount like(money_t);

  exec sql
    select amount
      into :amount
      from SERVICE_FEE
     where fee_code = :feeCode
       and currency = :currency;
  if not nxSqlOk(sqlstate: sqlcode: 'read fee': res) or sqlcode = 100;
    return 0;
  endif;
  return amount;
end-proc;
