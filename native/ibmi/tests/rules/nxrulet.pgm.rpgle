**free
// Runs the golden vectors of tools/rules/vectors.json against service program NXRULES.
// Output: TAP version 13 in spooled file QSYSPRT. Any failed, missing or aborted vector ends
// the program with escape message CPF9898, so a CL caller sees a failure.
ctl-opt main(nxRulesTest)
/if defined(*crtbndrpg)
        dftactgrp(*no)
        actgrp(*new)
/endif
        datfmt(*iso)
        decedit('0.')
        expropts(*maxdigits)
        option(*srcstmt: *nodebugio);

dcl-f qsysprt printer(132) usropn;

/include 'qrpgleref/nxrules.rpgleinc'

dcl-c GENERIC_MESSAGE 'CPF9898';
dcl-c SYSTEM_MESSAGES 'QCPFMSG   *LIBL     ';

dcl-pr sendProgramMessage extpgm('QSYS/QMHSNDPM');
  messageId        char(7) const;
  messageFile      char(20) const;
  messageData      char(128) const options(*varsize);
  dataLength       int(10) const;
  messageType      char(10) const;
  callStackEntry   char(10) const;
  callStackCounter int(10) const;
  messageKey       char(4);
  errorCode        char(8) options(*varsize);
end-pr;

dcl-s vectorId_t varchar(60) template;
dcl-s message_t varchar(128) template;

dcl-s holidays date(*iso) dim(NXR_MAX_HOLIDAYS);
dcl-s holidayCount int(10) inz(0);
dcl-ds tiers likeds(nxrTier_t) dim(NXR_MAX_TIERS);
dcl-s tierCount int(10) inz(0);
dcl-ds schedule likeds(nxrInstalment_t) dim(NXR_MAX_INSTALMENTS);

dcl-s planned int(10) inz(0);
dcl-s executed int(10) inz(0);
dcl-s failed int(10) inz(0);
dcl-s aborted ind inz(*off);

dcl-proc nxRulesTest;
  open qsysprt;
  printLine('TAP version 13');
  monitor;
    runVectors();
  on-error;
    aborted = *on;
    printLine('Bail out! Status ' + %char(%status) + ' after vector ' + %char(executed));
  endmon;
  printLine('# planned ' + %char(planned) + ', executed ' + %char(executed)
            + ', failed ' + %char(failed));
  close qsysprt;

  if aborted or failed > 0 or executed <> planned or planned = 0;
    failRun();
  endif;
end-proc;

dcl-proc runVectors;
/include 'tests/rules/nxrulev.rpgleinc'
end-proc;

dcl-proc plan;
  dcl-pi *n;
    vectorCount int(10) const;
  end-pi;

  planned = vectorCount;
  printLine('1..' + %char(vectorCount));
end-proc;

dcl-proc addHoliday;
  dcl-pi *n;
    holiday date(*iso) const;
  end-pi;

  holidayCount += 1;
  holidays(holidayCount) = holiday;
end-proc;

dcl-proc addTier;
  dcl-pi *n;
    minBalance like(nxrMoney_t) const;
    rate       like(nxrRate_t) const;
  end-pi;

  tierCount += 1;
  tiers(tierCount).minBalance = minBalance;
  tiers(tierCount).rate = rate;
end-proc;

dcl-proc vecPostingScale;
  dcl-pi *n;
    id       like(vectorId_t) const;
    currency varchar(64) const;
    expected int(10) const;
  end-pi;

  checkNumber(id: nxPostingScale(currency): expected);
end-proc;

dcl-proc vecRound;
  dcl-pi *n;
    id       like(vectorId_t) const;
    amount   like(nxrWide_t) const;
    scale    int(10) const;
    expected like(nxrMoney_t) const;
  end-pi;

  checkNumber(id: nxRound(amount: scale): expected);
end-proc;

dcl-proc vecRoundRefused;
  dcl-pi *n;
    id     like(vectorId_t) const;
    amount like(nxrWide_t) const;
    scale  int(10) const;
  end-pi;

  dcl-s rounded like(nxrMoney_t);
  dcl-s refused ind inz(*off);

  monitor;
    rounded = nxRound(amount: scale);
  on-error;
    refused = *on;
  endmon;
  checkTrue(id: refused: 'expected an escape message, got ' + %char(rounded));
end-proc;

dcl-proc vecRound6;
  dcl-pi *n;
    id       like(vectorId_t) const;
    amount   like(nxrWide_t) const;
    expected like(nxrRound6_t) const;
  end-pi;

  checkNumber(id: nxRound6(amount): expected);
end-proc;

dcl-proc vecRound12;
  dcl-pi *n;
    id       like(vectorId_t) const;
    amount   like(nxrWide_t) const;
    expected like(nxrRound12_t) const;
  end-pi;

  checkNumber(id: nxRound12(amount): expected);
end-proc;

dcl-proc vecAtScale;
  dcl-pi *n;
    id       like(vectorId_t) const;
    amount   like(nxrWide_t) const;
    scale    int(10) const;
    expected ind const;
  end-pi;

  checkIndicator(id: nxIsAtScale(amount: scale): expected);
end-proc;

dcl-proc vecTierRate;
  dcl-pi *n;
    id       like(vectorId_t) const;
    balance  like(nxrMoney_t) const;
    expected like(nxrRate_t) const;
  end-pi;

  checkNumber(id: nxSelectRate(balance: tiers: tierCount): expected);
end-proc;

dcl-proc vecInterest;
  dcl-pi *n;
    id         like(vectorId_t) const;
    balance    like(nxrMoney_t) const;
    annualRate like(nxrRate_t) const;
    days       int(10) const;
    expected   like(nxrAccrual_t) const;
  end-pi;

  checkNumber(id: nxSimpleInterest(balance: annualRate: days): expected);
end-proc;

dcl-proc vecPostedDelta;
  dcl-pi *n;
    id            like(vectorId_t) const;
    accrued       like(nxrAccrual_t) const;
    accruedPosted like(nxrMoney_t) const;
    scale         int(10) const;
    expected      like(nxrMoney_t) const;
  end-pi;

  checkNumber(id: nxPostedDelta(accrued: accruedPosted: scale): expected);
end-proc;

dcl-proc vecTermAccrual;
  dcl-pi *n;
    id               like(vectorId_t) const;
    principal        like(nxrMoney_t) const;
    annualRate       like(nxrRate_t) const;
    startDate        date(*iso) const;
    maturityDate     date(*iso) const;
    nextBusinessDate date(*iso) const;
    expected         like(nxrAccrual_t) const;
  end-pi;

  checkNumber(id: nxTermAccrual(principal: annualRate: startDate: maturityDate: nextBusinessDate)
              : expected);
end-proc;

dcl-proc vecInterestTax;
  dcl-pi *n;
    id          like(vectorId_t) const;
    gross       like(nxrMoney_t) const;
    ratePercent like(nxrRate_t) const;
    currency    char(3) const;
    taxableBase like(nxrMoney_t) const;
    exemptUpTo  like(nxrMoney_t) const;
    expected    like(nxrMoney_t) const;
  end-pi;

  checkNumber(id: nxInterestTax(gross: ratePercent: currency: taxableBase: exemptUpTo): expected);
end-proc;

dcl-proc vecPeriodicRate;
  dcl-pi *n;
    id         like(vectorId_t) const;
    annualRate like(nxrRate_t) const;
    expected   like(nxrPeriodRate_t) const;
  end-pi;

  checkNumber(id: nxPeriodicRate(annualRate): expected);
end-proc;

dcl-proc vecAnnuity;
  dcl-pi *n;
    id         like(vectorId_t) const;
    principal  like(nxrMoney_t) const;
    annualRate like(nxrRate_t) const;
    termMonths int(10) const;
    scale      int(10) const;
    expected   like(nxrMoney_t) const;
  end-pi;

  checkNumber(id: nxAnnuityPayment(principal: annualRate: termMonths: scale): expected);
end-proc;

dcl-proc vecSchedule;
  dcl-pi *n;
    id                  like(vectorId_t) const;
    principal           like(nxrMoney_t) const;
    annualRate          like(nxrRate_t) const;
    termMonths          int(10) const;
    startDate           date(*iso) const;
    scale               int(10) const;
    expectedCount       int(10) const;
    expectedPayment     like(nxrMoney_t) const;
    expectedPrincipal   like(nxrMoney_t) const;
    expectedInterest    like(nxrMoney_t) const;
    expectedLastPart    like(nxrMoney_t) const;
    expectedLastDueDate date(*iso) const;
  end-pi;

  dcl-s count int(10);
  dcl-s payment like(nxrMoney_t);
  dcl-s totalPrincipal like(nxrMoney_t) inz(0);
  dcl-s totalInterest like(nxrMoney_t) inz(0);
  dcl-s k int(10);

  count = nxBuildSchedule(principal: annualRate: termMonths: startDate: scale: schedule: payment);
  for k = 1 to count;
    totalPrincipal += schedule(k).principal;
    totalInterest += schedule(k).interest;
  endfor;
  checkTrue(id: count = expectedCount
                and payment = expectedPayment
                and totalPrincipal = expectedPrincipal
                and totalInterest = expectedInterest
                and schedule(count).principal = expectedLastPart
                and schedule(count).dueDate = expectedLastDueDate
            : 'count ' + %char(count) + ', payment ' + %char(payment)
              + ', principal ' + %char(totalPrincipal) + ', interest ' + %char(totalInterest));
end-proc;

dcl-proc vecScheduleRefused;
  dcl-pi *n;
    id         like(vectorId_t) const;
    principal  like(nxrMoney_t) const;
    annualRate like(nxrRate_t) const;
    termMonths int(10) const;
    startDate  date(*iso) const;
    scale      int(10) const;
  end-pi;

  dcl-s count int(10);
  dcl-s payment like(nxrMoney_t);

  count = nxBuildSchedule(principal: annualRate: termMonths: startDate: scale: schedule: payment);
  checkTrue(id: count = 0 and payment = 0
            : 'count ' + %char(count) + ', payment ' + %char(payment));
end-proc;

dcl-proc vecInstalment;
  dcl-pi *n;
    id                like(vectorId_t) const;
    principal         like(nxrMoney_t) const;
    annualRate        like(nxrRate_t) const;
    termMonths        int(10) const;
    startDate         date(*iso) const;
    scale             int(10) const;
    k                 int(10) const;
    expectedDueDate   date(*iso) const;
    expectedPrincipal like(nxrMoney_t) const;
    expectedInterest  like(nxrMoney_t) const;
  end-pi;

  dcl-s count int(10);
  dcl-s payment like(nxrMoney_t);

  count = nxBuildSchedule(principal: annualRate: termMonths: startDate: scale: schedule: payment);
  checkTrue(id: count = termMonths
                and schedule(k).number = k
                and schedule(k).dueDate = expectedDueDate
                and schedule(k).principal = expectedPrincipal
                and schedule(k).interest = expectedInterest
            : 'due ' + %char(schedule(k).dueDate) + ', principal ' + %char(schedule(k).principal)
              + ', interest ' + %char(schedule(k).interest));
end-proc;

dcl-proc vecPenalty;
  dcl-pi *n;
    id           like(vectorId_t) const;
    principalDue like(nxrMoney_t) const;
    interestDue  like(nxrMoney_t) const;
    penaltyRate  like(nxrRate_t) const;
    days         int(10) const;
    scale        int(10) const;
    expected     like(nxrMoney_t) const;
  end-pi;

  checkNumber(id: nxPenalty(principalDue: interestDue: penaltyRate: days: scale): expected);
end-proc;

dcl-proc vecPayoffAccrual;
  dcl-pi *n;
    id                 like(vectorId_t) const;
    scheduledPrincipal like(nxrMoney_t) const;
    annualRate         like(nxrRate_t) const;
    accrualStart       date(*iso) const;
    businessDate       date(*iso) const;
    scale              int(10) const;
    expected           like(nxrMoney_t) const;
  end-pi;

  checkNumber(id: nxPayoffAccrual(scheduledPrincipal: annualRate: accrualStart: businessDate
                                  : scale)
              : expected);
end-proc;

dcl-proc vecProvisionFee;
  dcl-pi *n;
    id        like(vectorId_t) const;
    principal like(nxrMoney_t) const;
    feeRate   like(nxrRate_t) const;
    scale     int(10) const;
    expected  like(nxrMoney_t) const;
  end-pi;

  checkNumber(id: nxProvisionFee(principal: feeRate: scale): expected);
end-proc;

dcl-proc vecFxConvert;
  dcl-pi *n;
    id       like(vectorId_t) const;
    amount   like(nxrMoney_t) const;
    fxRate   like(nxrFxRate_t) const;
    scale    int(10) const;
    expected like(nxrMoney_t) const;
  end-pi;

  checkNumber(id: nxFxConvert(amount: fxRate: scale): expected);
end-proc;

dcl-proc vecFxDealRate;
  dcl-pi *n;
    id                   like(vectorId_t) const;
    customerSellsForeign ind const;
    buyRate              like(nxrFxRate_t) const;
    sellRate             like(nxrFxRate_t) const;
    expected             like(nxrFxRate_t) const;
  end-pi;

  checkNumber(id: nxFxDealRate(customerSellsForeign: buyRate: sellRate): expected);
end-proc;

dcl-proc vecFxRateUsable;
  dcl-pi *n;
    id           like(vectorId_t) const;
    rateDate     date(*iso) const;
    businessDate date(*iso) const;
    maxAgeDays   int(10) const;
    expected     ind const;
  end-pi;

  checkIndicator(id: nxFxRateUsable(rateDate: businessDate: maxAgeDays): expected);
end-proc;

dcl-proc vecDaysBetween;
  dcl-pi *n;
    id       like(vectorId_t) const;
    fromDate date(*iso) const;
    toDate   date(*iso) const;
    expected int(10) const;
  end-pi;

  checkNumber(id: nxDaysBetween(fromDate: toDate): expected);
end-proc;

dcl-proc vecAddMonths;
  dcl-pi *n;
    id       like(vectorId_t) const;
    baseDate date(*iso) const;
    months   int(10) const;
    expected date(*iso) const;
  end-pi;

  checkDate(id: nxAddMonths(baseDate: months): expected);
end-proc;

dcl-proc vecBusinessDay;
  dcl-pi *n;
    id           like(vectorId_t) const;
    calendarDate date(*iso) const;
    listed       int(10) const;
    expected     ind const;
  end-pi;

  checkIndicator(id: nxIsBusinessDay(calendarDate: holidays: listed): expected);
end-proc;

dcl-proc vecNextBusinessDay;
  dcl-pi *n;
    id           like(vectorId_t) const;
    calendarDate date(*iso) const;
    expected     date(*iso) const;
  end-pi;

  checkDate(id: nxNextBusinessDay(calendarDate: holidays: holidayCount): expected);
end-proc;

dcl-proc vecMonthEnd;
  dcl-pi *n;
    id           like(vectorId_t) const;
    calendarDate date(*iso) const;
    expected     ind const;
  end-pi;

  checkIndicator(id: nxIsMonthEnd(calendarDate: holidays: holidayCount): expected);
end-proc;

dcl-proc vecYearEnd;
  dcl-pi *n;
    id           like(vectorId_t) const;
    calendarDate date(*iso) const;
    expected     ind const;
  end-pi;

  checkIndicator(id: nxIsYearEnd(calendarDate: holidays: holidayCount): expected);
end-proc;

// Every rule result has at most 19 integer digits and 12 decimals, the width of nxrRound12_t.
dcl-proc checkNumber;
  dcl-pi *n;
    id       like(vectorId_t) const;
    actual   like(nxrRound12_t) const;
    expected like(nxrRound12_t) const;
  end-pi;

  checkTrue(id: actual = expected
            : 'expected ' + %char(expected) + ', got ' + %char(actual));
end-proc;

dcl-proc checkDate;
  dcl-pi *n;
    id       like(vectorId_t) const;
    actual   date(*iso) const;
    expected date(*iso) const;
  end-pi;

  checkTrue(id: actual = expected
            : 'expected ' + %char(expected) + ', got ' + %char(actual));
end-proc;

dcl-proc checkIndicator;
  dcl-pi *n;
    id       like(vectorId_t) const;
    actual   ind const;
    expected ind const;
  end-pi;

  if expected;
    checkTrue(id: actual: 'expected *ON, got *OFF');
  else;
    checkTrue(id: not actual: 'expected *OFF, got *ON');
  endif;
end-proc;

dcl-proc checkTrue;
  dcl-pi *n;
    id     like(vectorId_t) const;
    passed ind const;
    detail like(message_t) const;
  end-pi;

  executed += 1;
  if passed;
    printLine('ok ' + %char(executed) + ' - ' + id);
  else;
    failed += 1;
    printLine('not ok ' + %char(executed) + ' - ' + id);
    printLine('# ' + detail);
  endif;
end-proc;

dcl-proc printLine;
  dcl-pi *n;
    text varchar(132) const;
  end-pi;

  dcl-ds line len(132) qualified;
    text char(132) pos(1);
  end-ds;

  line.text = text;
  write qsysprt line;
end-proc;

dcl-proc failRun;
  dcl-s text like(message_t);
  dcl-s messageKey char(4);
  dcl-ds errorCode qualified;
    bytesProvided  int(10) inz(0);
    bytesAvailable int(10) inz(0);
  end-ds;

  text = 'NXRULET: planned ' + %char(planned) + ', executed ' + %char(executed)
         + ', failed ' + %char(failed) + '. See spooled file QSYSPRT';
  // *PGMBDY is the program entry of NXRULET, one entry above it is the caller.
  sendProgramMessage(GENERIC_MESSAGE: SYSTEM_MESSAGES: text: %len(text): '*ESCAPE': '*PGMBDY': 1
                     : messageKey: errorCode);
end-proc;
