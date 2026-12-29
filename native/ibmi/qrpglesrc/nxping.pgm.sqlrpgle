**free
ctl-opt main(ping)
        datfmt(*iso)
        reqprexp(*no)
        option(*srcstmt: *nodebugio)
        text('Nexus400 availability check');

dcl-ds jobStatus psds qualified;
  library char(10) pos(81);
end-ds;

dcl-s buildName varchar(21);
dcl-s buildArea char(40) dtaara(buildName);

exec sql set option commit = *cs, naming = *sql, datfmt = *iso, closqlcsr = *endactgrp;

// Body of SQL procedure NX_PING. It reads one row and changes nothing, so a health probe never
// waits for a posting.
dcl-proc ping;
  dcl-pi *n extpgm('NXPING');
    buildId      varchar(40);
    systemLevel  varchar(10);
    businessDate char(10);
    dayState     varchar(7);
    nulls        int(5) dim(4);
  end-pi;

  dcl-s openDate date(*iso);

  nulls(*) = 0;
  buildName = %trimr(jobStatus.library) + '/NXBUILDID';
  in(e) buildArea;
  if %error();
    nulls(1) = -1;
  else;
    buildId = %trimr(buildArea);
  endif;

  exec sql
    select coalesce(varchar(os_version concat '.' concat os_release, 10), '')
      into :systemLevel
      from SYSIBMADM.ENV_SYS_INFO;
  if sqlcode <> 0;
    nulls(2) = -1;
  endif;

  exec sql
    select business_date, day_state
      into :openDate, :dayState
      from BUSINESS_DAY
     where id = 1
      with ur;
  if sqlcode <> 0;
    nulls(3) = -1;
    nulls(4) = -1;
  else;
    businessDate = %char(openDate: *iso);
  endif;
end-proc;
