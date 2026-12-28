-- Work table of the toolchain proof. Created only for the spike and dropped after it.
create or replace table NXSPIKE (
  step_no integer not null,
  amount decimal(19, 2) not null,
  constraint nxspike_pk primary key (step_no)
);

label on table NXSPIKE is 'Toolchain proof';
