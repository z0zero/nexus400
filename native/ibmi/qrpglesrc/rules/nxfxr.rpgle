**free
ctl-opt nomain
        datfmt(*iso)
        expropts(*maxdigits)
        reqprexp(*require)
        option(*srcstmt: *nodebugio);

/include 'qrpgleref/nxrules.rpgleinc'

dcl-proc nxFxConvert export;
  dcl-pi *n like(nxrMoney_t);
    amount like(nxrMoney_t) const;
    fxRate like(nxrFxRate_t) const;
    scale  int(10) const;
  end-pi;

  // 19 + 15 digits with 8 decimals: exact before the single rounding.
  return nxRound(amount * fxRate: scale);
end-proc;

dcl-proc nxFxDealRate export;
  dcl-pi *n like(nxrFxRate_t);
    customerSellsForeign ind const;
    buyRate              like(nxrFxRate_t) const;
    sellRate             like(nxrFxRate_t) const;
  end-pi;

  if customerSellsForeign;
    return buyRate;
  endif;
  return sellRate;
end-proc;

dcl-proc nxFxRateUsable export;
  dcl-pi *n ind;
    rateDate     date(*iso) const;
    businessDate date(*iso) const;
    maxAgeDays   int(10) const;
  end-pi;

  dcl-s ageDays int(10);

  ageDays = nxDaysBetween(rateDate: businessDate);
  return (ageDays >= 0 and ageDays <= maxAgeDays);
end-proc;
