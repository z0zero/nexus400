**free
ctl-opt main(nxNextScenario)
        datfmt(*iso)
        decedit('0.')
        reqprexp(*require)
        option(*srcstmt: *nodebugio)
        text('Nexus400 next scenario');

/include 'tests/scenario/nxtest.rpgleinc'
/include 'qrpgleref/nxcore.rpgleinc'

exec sql set option commit = *cs, naming = *sql, datfmt = *iso, closqlcsr = *endactgrp;

// CL cannot read a table with SQL, and it needs the business date before it loads the data.
dcl-proc nxNextScenario;
  dcl-pi *n;
    wanted       char(6) const;
    scenario     char(6);
    businessDate char(10);
  end-pi;

  dcl-ds found qualified inz;
    scenario     like(scenario_t);
    businessDate varchar(10);
  end-ds;

  exec sql
    select scenario, coalesce(char(business_date), '')
      into :found
      from TEST_SCENARIO
     where scenario > :scenario
       and (scenario = :wanted or :wanted = '*ALL')
     order by scenario
     fetch first 1 row only;
  if sqlcode < 0;
    tstFail('The scenarios could not be read');
  endif;
  clear scenario;
  clear businessDate;
  if nxRowRead(sqlcode);
    scenario = found.scenario;
    businessDate = found.businessDate;
  endif;
end-proc;
