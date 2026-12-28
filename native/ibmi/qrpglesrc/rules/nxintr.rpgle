**free
ctl-opt nomain
        datfmt(*iso)
        expropts(*maxdigits)
        reqprexp(*require)
        option(*srcstmt: *nodebugio);

/include 'qrpgleref/nxrules.rpgleinc'

dcl-c DAY_BASIS_PERCENT 36500;

dcl-proc nxSelectRate export;
  dcl-pi *n like(nxrRate_t);
    balance   like(nxrMoney_t) const;
    tiers     likeds(nxrTier_t) dim(NXR_MAX_TIERS) const options(*varsize);
    tierCount int(10) const;
  end-pi;

  dcl-s highestFloor like(nxrMoney_t) inz(-1);
  dcl-s selectedRate like(nxrRate_t) inz(0);
  dcl-s i int(10);

  for i = 1 to tierCount;
    if tiers(i).minBalance <= balance and tiers(i).minBalance > highestFloor;
      highestFloor = tiers(i).minBalance;
      selectedRate = tiers(i).rate;
    endif;
  endfor;
  return selectedRate;
end-proc;

dcl-proc nxInterestQuotient export;
  dcl-pi *n like(nxrWide_t);
    balance    like(nxrMoney_t) const;
    annualRate like(nxrRate_t) const;
    days       int(10) const;
  end-pi;

  dcl-s dayCount packed(7: 0);
  // 19 + 9 + 7 digits and 2 + 6 decimals: the product is exact.
  dcl-s product packed(35: 8);

  if balance <= 0 or days <= 0;
    return 0;
  endif;
  dayCount = days;
  product = balance * annualRate * dayCount;
  // 27 integer digits leave 63 - 27 = 36 decimals for the quotient, 24 are kept.
  return %dec(product / DAY_BASIS_PERCENT: 43: 24);
end-proc;

dcl-proc nxSimpleInterest export;
  dcl-pi *n like(nxrAccrual_t);
    balance    like(nxrMoney_t) const;
    annualRate like(nxrRate_t) const;
    days       int(10) const;
  end-pi;

  return nxRound6(nxInterestQuotient(balance: annualRate: days));
end-proc;

dcl-proc nxTermAccrual export;
  dcl-pi *n like(nxrAccrual_t);
    principal        like(nxrMoney_t) const;
    annualRate       like(nxrRate_t) const;
    startDate        date(*iso) const;
    maturityDate     date(*iso) const;
    nextBusinessDate date(*iso) const;
  end-pi;

  dcl-s accrualEnd date(*iso);

  accrualEnd = maturityDate;
  if nextBusinessDate < maturityDate;
    accrualEnd = nextBusinessDate;
  endif;
  return nxSimpleInterest(principal: annualRate: nxDaysBetween(startDate: accrualEnd));
end-proc;

dcl-proc nxPostedDelta export;
  dcl-pi *n like(nxrMoney_t);
    accrued       like(nxrAccrual_t) const;
    accruedPosted like(nxrMoney_t) const;
    scale         int(10) const;
  end-pi;

  return nxRound(accrued: scale) - accruedPosted;
end-proc;

dcl-proc nxInterestTax export;
  dcl-pi *n like(nxrMoney_t);
    gross       like(nxrMoney_t) const;
    ratePercent like(nxrRate_t) const;
    currency    char(3) const;
    taxableBase like(nxrMoney_t) const;
    exemptUpTo  like(nxrMoney_t) const;
  end-pi;

  // 19 + 9 digits, exact. Dividing by 100 then has 63 - 20 = 43 decimals available.
  dcl-s product packed(28: 8);

  if currency = NXR_BASE_CURRENCY and taxableBase <= exemptUpTo;
    return 0;
  endif;
  product = gross * ratePercent;
  return nxRound(%dec(product / 100: 43: 24): nxPostingScale(currency));
end-proc;
