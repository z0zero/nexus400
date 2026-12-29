-- Tables of the scenario tests. NXBUILD creates them in a sandbox only.

-- Scenarios of contracts/fixtures. business_date replaces the open business day of the seed.
create or replace table TEST_SCENARIO for system name TESTSCEN (
  scenario varchar(6) not null,
  title varchar(100) not null,
  business_date for column BUSDATE date,
  constraint test_scenario_pk primary key (scenario)
);

label on table TEST_SCENARIO is 'Test scenarios';

create or replace table TEST_STEP (
  scenario varchar(6) not null,
  step_no integer not null,
  step_id varchar(40) not null,
  operation varchar(24) not null,
  user_id varchar(10) not null,
  channel varchar(10) not null,
  request_key for column REQKEY varchar(200),
  payload varchar(4000) ccsid 1208 not null,
  fault varchar(24),
  requests integer not null,
  distinct_keys for column DISTKEYS char(1) not null,
  constraint test_step_pk primary key (scenario, step_no)
);

label on table TEST_STEP is 'Commands of the test scenarios';

-- What the gate answered. The members of a result that later steps refer to have a column each.
create or replace table TEST_ANSWER for system name TESTANSW (
  scenario varchar(6) not null,
  step_no integer not null,
  request_no integer not null,
  correlation_id for column CORRID varchar(64) not null,
  outcome varchar(60) not null,
  error_field for column ERRFIELD varchar(64),
  business_date for column BUSDATE varchar(10),
  result_names for column RESNAMES varchar(200),
  reference varchar(20),
  approval_id for column APPRID varchar(20),
  account_no varchar(20),
  cif_no varchar(20),
  hold_id varchar(20),
  va_no varchar(40),
  order_id varchar(20),
  suspense_id for column SUSPID varchar(20),
  exception_id for column EXCID varchar(20),
  risk_flag_id for column FLAGID varchar(20),
  constraint test_answer_pk primary key (scenario, step_no, request_no)
);

label on table TEST_ANSWER is 'Answers of the command gate';

-- side: E expected, S seed before the first step, A actual after the last one.
create or replace table TEST_FACT (
  scenario varchar(6) not null,
  side char(1) not null,
  kind varchar(10) not null,
  item varchar(100) not null,
  fact_value for column FACTVALUE varchar(1500) ccsid 1208 not null,
  constraint test_fact_pk primary key (scenario, side, kind, item)
);

label on table TEST_FACT is 'State as comparable facts';

-- One line of the report per test (passed is Y or N) or per note (passed is null).
create or replace table TEST_REPORT for system name TESTRPT (
  line_no bigint not null generated always as identity (start with 1 increment by 1 no cache order),
  passed char(1),
  line_text for column LINETEXT varchar(120) not null,
  constraint test_report_pk primary key (line_no)
);

label on table TEST_REPORT is 'Report of the scenario tests';
