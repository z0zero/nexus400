**free
ctl-opt nomain
        datfmt(*iso)
        decedit('0.')
        reqprexp(*require)
        option(*srcstmt: *nodebugio)
        text('Nexus400 foreign exchange');

/include 'qrpgleref/nxops.rpgleinc'
/include 'qrpgleref/nxrules.rpgleinc'

// Largest amount without decimals that money_t holds.
dcl-c MAX_MONEY 99999999999999999;

dcl-ds quote_t qualified template inz;
  rateDate date(*iso);
  buy      packed(15: 6);
  sell     packed(15: 6);
end-ds;

exec sql set option commit = *cs, naming = *sql, datfmt = *iso, closqlcsr = *endactgrp;

dcl-proc nxFxDeal export;
  dcl-pi *n;
    ctx     likeds(ctx_t);
    payload likeds(payload_t) const;
    res     likeds(result_t);
  end-pi;

  dcl-ds debited likeds(account_t);
  dcl-ds credited likeds(account_t);
  dcl-ds foreignSide likeds(account_t);
  dcl-ds quote likeds(quote_t);
  dcl-ds terms likeds(terms_t) inz(*likeds);
  dcl-ds draft likeds(draft_t);
  dcl-s customerSells ind;
  dcl-s customerBuys ind;
  dcl-s amount like(money_t);
  dcl-s rate like(fxRate_t);
  dcl-s rupiah like(money_t);

  if not nxLoadPair(nxRef(payload: 'fromAccountNo'): 'fromAccountNo':
                    nxRef(payload: 'toAccountNo'): 'toAccountNo': debited: credited: res)
     or not nxCheckDebit(debited: 'fromAccountNo': res)
     or not nxCheckCredit(credited: 'toAccountNo': res);
    return;
  endif;

  // Sell and buy are the view of the customer and speak of the foreign currency.
  customerSells = (credited.currency = NX_IDR);
  customerBuys = (debited.currency = NX_IDR);
  if customerSells = customerBuys;
    nxFail(res: NXE_FX_PAIR_UNSUPPORTED: 'toAccountNo');
    return;
  endif;
  foreignSide = credited;
  if customerSells;
    foreignSide = debited;
  endif;

  amount = nxAmount(payload: 'foreignAmount');
  if not nxCheckScale(payload: 'foreignAmount': foreignSide.postingScale: res)
     or not readQuote(ctx: foreignSide.currency: quote: res);
    return;
  endif;
  rate = nxFxDealRate(customerSells: quote.buy: quote.sell);

  if customerSells and not nxCheckFunds(debited: amount: 'foreignAmount': res);
    return;
  endif;
  // A price beyond the money type exceeds every balance. The conversion would end in an overflow.
  if customerBuys and amount * rate > MAX_MONEY;
    nxFail(res: NXE_INSUFFICIENT_FUNDS: 'foreignAmount');
    return;
  endif;
  rupiah = nxFxConvert(amount: rate: nxPostingScale(NX_IDR));
  if customerBuys and not nxCheckFunds(debited: rupiah: 'foreignAmount': res);
    return;
  endif;

  terms.hasAmount = *on;
  terms.amount = rupiah;
  terms.currency = NX_IDR;
  terms.originBranch = nxOriginBranch(ctx: debited.branchCode);
  terms.summary = 'Exchange of ' + nxMoneyText(amount) + ' ' + foreignSide.currency + ' at '
                + %char(rate) + ' from ' + debited.accountNo + ' to ' + credited.accountNo;
  if not nxAuthorise(ctx: payload: terms: res);
    return;
  endif;

  nxDraftOpen(draft: 'FXD': terms.originBranch: '');
  if customerSells;
    nxDraftAccount(draft: debited: NX_DEBIT: amount);
    nxDraftGl(draft: NX_CENTRAL: NX_GL_FX_POSITION: foreignSide.currency: NX_CREDIT: amount);
    nxDraftGl(draft: NX_CENTRAL: NX_GL_FX_COUNTER: NX_IDR: NX_DEBIT: rupiah);
    nxDraftAccount(draft: credited: NX_CREDIT: rupiah);
  else;
    nxDraftAccount(draft: debited: NX_DEBIT: rupiah);
    nxDraftGl(draft: NX_CENTRAL: NX_GL_FX_COUNTER: NX_IDR: NX_CREDIT: rupiah);
    nxDraftGl(draft: NX_CENTRAL: NX_GL_FX_POSITION: foreignSide.currency: NX_DEBIT: amount);
    nxDraftAccount(draft: credited: NX_CREDIT: amount);
  endif;
  if nxPost(ctx: draft: res) > 0;
    nxAddDetail(res: 'rate': %char(rate));
    nxAddDetail(res: 'idrAmount': nxMoneyText(rupiah));
  endif;
end-proc;

// The latest rate on or before the business date, unless it is too old.
dcl-proc readQuote;
  dcl-pi *n ind;
    ctx      likeds(ctx_t) const;
    currency varchar(3) const;
    quote    likeds(quote_t);
    res      likeds(result_t);
  end-pi;

  dcl-ds latest likeds(quote_t) inz(*likeds);
  dcl-s maxAgeDays int(10);

  maxAgeDays = %int(nxParameterNumber('fx.rate.maxAgeDays': res));
  if res.errorSymbol <> '' or res.retry;
    return *off;
  endif;
  exec sql
    select rate_date, buy_rate, sell_rate
      into :latest.rateDate, :latest.buy, :latest.sell
      from FX_RATE
     where currency = :currency
       and rate_date <= :ctx.businessDate
     order by rate_date desc
     fetch first 1 row only;
  if not nxSqlOk(sqlstate: sqlcode: 'read FX rate': res);
    return *off;
  endif;
  if sqlcode = 100 or not nxFxRateUsable(latest.rateDate: ctx.businessDate: maxAgeDays);
    nxFail(res: NXE_FX_RATE_UNAVAILABLE: 'foreignAmount');
    return *off;
  endif;
  quote = latest;
  return *on;
end-proc;

dcl-proc nxFxRateSet export;
  dcl-pi *n;
    ctx     likeds(ctx_t);
    payload likeds(payload_t) const;
    res     likeds(result_t);
  end-pi;

  dcl-s currency like(ref_t);
  dcl-s rateDate date(*iso);
  dcl-s buy like(fxRate_t);
  dcl-s mid like(fxRate_t);
  dcl-s sell like(fxRate_t);

  currency = nxRef(payload: 'currency');
  if currency = NX_IDR or nxPostingScale(currency) = NXR_SCALE_UNKNOWN;
    nxFail(res: NXE_VALIDATION_FAILED: 'currency': 'Expected a known foreign currency.');
    return;
  endif;
  rateDate = %date(nxRef(payload: 'rateDate'): *iso);
  if rateDate > ctx.businessDate;
    nxFail(res: NXE_VALIDATION_FAILED: 'rateDate': 'The date is after the business date.');
    return;
  endif;
  if not takeRate(payload: 'buy': buy: res)
     or not takeRate(payload: 'mid': mid: res)
     or not takeRate(payload: 'sell': sell: res);
    return;
  endif;
  if buy > mid or mid > sell;
    nxFail(res: NXE_VALIDATION_FAILED: 'mid': 'Expected buy, mid and sell in ascending order.');
    return;
  endif;

  if nxAuthoriseService(ctx: payload: 'Rate of ' + currency + ' for ' + %char(rateDate: *iso)
                        + ': buy ' + %char(buy) + ', mid ' + %char(mid) + ', sell '
                        + %char(sell): res)
     and storeRate(currency: rateDate: buy: mid: sell: res);
    res.status = NX_COMPLETED;
  endif;
end-proc;

dcl-proc takeRate;
  dcl-pi *n ind;
    payload likeds(payload_t) const;
    name    varchar(40) const;
    rate    like(fxRate_t);
    res     likeds(result_t);
  end-pi;

  if not nxReadRate(nxText(payload: name): rate);
    nxFail(res: NXE_VALIDATION_FAILED: name: 'Expected a decimal with at most 6 decimals.');
    return *off;
  endif;
  if rate = 0;
    nxFail(res: NXE_VALIDATION_FAILED: name: 'The rate must be above zero.');
    return *off;
  endif;
  return *on;
end-proc;

dcl-proc storeRate;
  dcl-pi *n ind;
    currency like(ref_t) const;
    rateDate date(*iso) const;
    buy      like(fxRate_t) const;
    mid      like(fxRate_t) const;
    sell     like(fxRate_t) const;
    res      likeds(result_t);
  end-pi;

  exec sql
    update FX_RATE
       set buy_rate = :buy,
           mid_rate = :mid,
           sell_rate = :sell
     where currency = :currency
       and rate_date = :rateDate;
  if not nxSqlOk(sqlstate: sqlcode: 'update FX rate': res);
    return *off;
  endif;
  if sqlcode <> 100;
    return *on;
  endif;
  exec sql
    insert into FX_RATE (currency, rate_date, buy_rate, mid_rate, sell_rate)
    values (:currency, :rateDate, :buy, :mid, :sell);
  return nxSqlOk(sqlstate: sqlcode: 'insert FX rate': res);
end-proc;
