create role workflow login;
create schema lab26;
create table lab26.pulse (
  seq bigint generated always as identity primary key,
  observed timestamptz not null,
  boot timestamptz not null
);

-- Serialize before taking time. A queued call cannot backfill an outage.
create function lab26.tick() returns boolean
language plpgsql security definer set search_path=pg_catalog as $$
declare
  last_sample lab26.pulse%rowtype;
  instant timestamptz;
begin
  lock table lab26.pulse in share row exclusive mode;
  select * into last_sample from lab26.pulse order by seq desc limit 1;
  instant := clock_timestamp();
  if last_sample.boot = pg_postmaster_start_time()
     and instant >= last_sample.observed
     and instant < last_sample.observed + interval '20 seconds' then
    return false;
  end if;
  insert into lab26.pulse values (default, instant, pg_postmaster_start_time());
  return true;
end;
$$;

-- Use insertion order so clock reversals cannot be hidden by sorting timestamps.
create view lab26.streak as
with steps as (
  select seq, observed, boot,
         observed - lag(observed) over w as gap,
         lag(boot) over w as previous_boot
  from lab26.pulse window w as (order by seq)
), marked as (
  select *, max(seq) filter (
    where boot is distinct from previous_boot or gap < interval '0'
       or gap > interval '90 seconds'
  ) over () as first_seq
  from steps
)
select min(observed) as started, max(observed) as latest, max(boot) as boot,
       count(*) as samples,
       count(distinct floor(extract(epoch from observed)/60)) as minutes_seen
from marked where seq >= first_seq;

-- The clock parameters are private to the owner and the synthetic boundary tests.
create function lab26.report(at_time timestamptz, server_start timestamptz)
returns table (state text, samples bigint, elapsed_seconds bigint)
language sql stable set search_path=pg_catalog as $$
  select case
    when s.samples=0 then 'empty'
    when s.boot is distinct from server_start then 'restarted'
    when s.started < server_start or s.latest > at_time then 'clock_error'
    when at_time - s.latest > interval '90 seconds' then 'stale'
    when s.latest - s.started >= interval '24 hours' and s.minutes_seen >= 1441
      then 'coverage_24h'
    else 'collecting'
  end, s.samples, coalesce(floor(extract(epoch from s.latest - s.started))::bigint,0)
  from lab26.streak s;
$$;

create function lab26.current_report()
returns table (state text, samples bigint, elapsed_seconds bigint)
language sql stable security definer set search_path=pg_catalog as $$
  select * from lab26.report(statement_timestamp(),pg_postmaster_start_time());
$$;
revoke execute on function lab26.tick(), lab26.report(timestamptz,timestamptz),
  lab26.current_report() from public;
grant usage on schema lab26 to workflow;
grant execute on function lab26.tick(), lab26.current_report() to workflow;
