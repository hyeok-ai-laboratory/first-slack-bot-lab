create schema lab10;
create table lab10.inbox (
  event_id text primary key check (event_id ~ '^Ev[A-Za-z0-9]+$'),
  channel text not null check (channel = 'CLABONLY'),
  thread_ts text not null check (thread_ts ~ '^[0-9]{10}[.][0-9]{6}$'),
  intent text not null check (intent in ('preview','why'))
);
create role workflow login;
grant usage on schema lab10 to workflow;
grant insert on lab10.inbox to workflow;
grant select(event_id) on lab10.inbox to workflow;
