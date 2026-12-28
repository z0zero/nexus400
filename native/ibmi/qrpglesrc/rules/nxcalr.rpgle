**free
ctl-opt nomain
        datfmt(*iso)
        expropts(*maxdigits)
        reqprexp(*require)
        option(*srcstmt: *nodebugio);

/include 'qrpgleref/nxrules.rpgleinc'

dcl-c KNOWN_SATURDAY d'2000-01-01';
dcl-c DAYS_PER_WEEK  7;

dcl-proc nxDaysBetween export;
  dcl-pi *n int(10);
    fromDate date(*iso) const;
    toDate   date(*iso) const;
  end-pi;

  return %diff(toDate: fromDate: *days);
end-proc;

dcl-proc nxAddMonths export;
  dcl-pi *n date(*iso);
    baseDate date(*iso) const;
    months   int(10) const;
  end-pi;

  return baseDate + %months(months);
end-proc;

dcl-proc nxIsBusinessDay export;
  dcl-pi *n ind;
    calendarDate date(*iso) const;
    holidays     date(*iso) dim(NXR_MAX_HOLIDAYS) const options(*varsize);
    holidayCount int(10) const;
  end-pi;

  dcl-s daysAfterSaturday int(10);

  daysAfterSaturday = %rem(nxDaysBetween(KNOWN_SATURDAY: calendarDate): DAYS_PER_WEEK);
  // %REM keeps the sign of the dividend for dates before the known Saturday.
  if daysAfterSaturday < 0;
    daysAfterSaturday += DAYS_PER_WEEK;
  endif;
  if daysAfterSaturday <= 1;
    return *off;
  endif;
  if holidayCount < 1;
    return *on;
  endif;
  return (%lookup(calendarDate: holidays: 1: holidayCount) = 0);
end-proc;

dcl-proc nxNextBusinessDay export;
  dcl-pi *n date(*iso);
    calendarDate date(*iso) const;
    holidays     date(*iso) dim(NXR_MAX_HOLIDAYS) const options(*varsize);
    holidayCount int(10) const;
  end-pi;

  dcl-s candidate date(*iso);

  candidate = calendarDate + %days(1);
  dow not nxIsBusinessDay(candidate: holidays: holidayCount);
    candidate = candidate + %days(1);
  enddo;
  return candidate;
end-proc;

dcl-proc nxIsMonthEnd export;
  dcl-pi *n ind;
    calendarDate date(*iso) const;
    holidays     date(*iso) dim(NXR_MAX_HOLIDAYS) const options(*varsize);
    holidayCount int(10) const;
  end-pi;

  dcl-s nextDate date(*iso);

  if not nxIsBusinessDay(calendarDate: holidays: holidayCount);
    return *off;
  endif;
  nextDate = nxNextBusinessDay(calendarDate: holidays: holidayCount);
  return (%subdt(nextDate: *months) <> %subdt(calendarDate: *months));
end-proc;

dcl-proc nxIsYearEnd export;
  dcl-pi *n ind;
    calendarDate date(*iso) const;
    holidays     date(*iso) dim(NXR_MAX_HOLIDAYS) const options(*varsize);
    holidayCount int(10) const;
  end-pi;

  dcl-s nextDate date(*iso);

  if not nxIsBusinessDay(calendarDate: holidays: holidayCount);
    return *off;
  endif;
  nextDate = nxNextBusinessDay(calendarDate: holidays: holidayCount);
  return (%subdt(nextDate: *years) <> %subdt(calendarDate: *years));
end-proc;
