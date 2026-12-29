**free
ctl-opt nomain
        datfmt(*iso)
        expropts(*maxdigits)
        reqprexp(*require)
        option(*srcstmt: *nodebugio);

/include 'qrpgleref/nxrules.rpgleinc'

dcl-c MONTHLY_BASIS_PERCENT 1200;

dcl-proc nxPeriodicRate export;
  dcl-pi *n like(nxrPeriodRate_t);
    annualRate like(nxrRate_t) const;
  end-pi;

  // 3 integer digits leave 60 decimals for the quotient, far beyond the 12 returned.
  return(h) annualRate / MONTHLY_BASIS_PERCENT;
end-proc;

dcl-proc nxAnnuityPayment export;
  dcl-pi *n like(nxrMoney_t);
    principal  like(nxrMoney_t) const;
    annualRate like(nxrRate_t) const;
    termMonths int(10) const;
    scale      int(10) const;
  end-pi;

  dcl-s periodicRate like(nxrPeriodRate_t);
  dcl-s compounding like(nxrPeriodRate_t);
  dcl-s factor like(nxrFactor_t) inz(1);
  dcl-s growth like(nxrFactor_t);
  dcl-s financed like(nxrRound6_t);
  dcl-s month int(10);

  if termMonths < 1;
    return 0;
  endif;
  periodicRate = nxPeriodicRate(annualRate);
  if periodicRate = 0;
    return nxRound(%dec(principal / termMonths: 43: 24): scale);
  endif;

  compounding = 1 + periodicRate;
  for month = 1 to termMonths;
    // 27 + 13 digits with 24 decimals: exact before the single rounding.
    eval(h) factor = factor * compounding;
  endfor;

  // 59 digits with 26 decimals: exact before the single rounding.
  eval(h) financed = principal * periodicRate * factor;
  growth = factor - 1;
  // 19 integer digits over 12 decimals leave 63 - 31 = 32 decimals for the quotient.
  return nxRound(%dec(financed / growth: 43: 24): scale);
end-proc;

dcl-proc nxBuildSchedule export;
  dcl-pi *n int(10);
    principal  like(nxrMoney_t) const;
    annualRate like(nxrRate_t) const;
    termMonths int(10) const;
    startDate  date(*iso) const;
    scale      int(10) const;
    schedule   likeds(nxrInstalment_t) dim(NXR_MAX_INSTALMENTS);
    payment    like(nxrMoney_t);
  end-pi;

  dcl-s periodicRate like(nxrPeriodRate_t);
  dcl-s outstanding like(nxrMoney_t);
  dcl-s principalPart like(nxrMoney_t);
  dcl-s interestPart like(nxrMoney_t);
  dcl-s k int(10);

  payment = 0;
  if principal <= 0 or annualRate < 0 or termMonths < 1 or termMonths > NXR_MAX_INSTALMENTS;
    return 0;
  endif;

  payment = nxAnnuityPayment(principal: annualRate: termMonths: scale);
  periodicRate = nxPeriodicRate(annualRate);
  outstanding = principal;
  for k = 1 to termMonths;
    interestPart = nxRound(outstanding * periodicRate: scale);
    if k = termMonths;
      principalPart = outstanding;
    else;
      principalPart = payment - interestPart;
    endif;
    if principalPart <= 0 or principalPart > outstanding;
      payment = 0;
      return 0;
    endif;
    schedule(k).number = k;
    schedule(k).dueDate = nxAddMonths(startDate: k);
    schedule(k).principal = principalPart;
    schedule(k).interest = interestPart;
    outstanding -= principalPart;
  endfor;
  return termMonths;
end-proc;

dcl-proc nxPenalty export;
  dcl-pi *n like(nxrMoney_t);
    principalDue like(nxrMoney_t) const;
    interestDue  like(nxrMoney_t) const;
    penaltyRate  like(nxrRate_t) const;
    days         int(10) const;
    scale        int(10) const;
  end-pi;

  // The unrounded quotient avoids a second rounding: 0.4999996 must give 0, not 1.
  return nxRound(nxInterestQuotient(principalDue + interestDue: penaltyRate: days): scale);
end-proc;

dcl-proc nxPayoffAccrual export;
  dcl-pi *n like(nxrMoney_t);
    scheduledPrincipal like(nxrMoney_t) const;
    annualRate         like(nxrRate_t) const;
    accrualStart       date(*iso) const;
    businessDate       date(*iso) const;
    scale              int(10) const;
  end-pi;

  dcl-s days int(10);

  days = nxDaysBetween(accrualStart: businessDate);
  return nxRound(nxInterestQuotient(scheduledPrincipal: annualRate: days): scale);
end-proc;

dcl-proc nxProvisionFee export;
  dcl-pi *n like(nxrMoney_t);
    principal like(nxrMoney_t) const;
    feeRate   like(nxrRate_t) const;
    scale     int(10) const;
  end-pi;

  dcl-s product packed(28: 8);

  product = principal * feeRate;
  return nxRound(%dec(product / 100: 43: 24): scale);
end-proc;
