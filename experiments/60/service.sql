-- Disposable single-target lab. Only the fixture owner supplies socket status.
create schema lab60;
create table lab60.socket (
  singleton boolean primary key check(singleton),
  observed timestamptz not null,
  boot timestamptz not null,
  connected boolean not null,
  generation bigint not null
);
create table lab60.sample (
  seq bigint primary key references lab26.pulse,
  generation bigint,
  connected boolean,
  posts integer not null,
  writes integer not null
);
-- Bind to the schema of this disposable fixture at setup time.
do $$
begin
  if to_regclass('public.task_requests') is null then
    create view lab60.write_states as select state from public.proposal;
  else
    create view lab60.write_states as
      select state from public.proposal
      union all select state from public.task_requests;
  end if;
end;
$$;

-- Mirror the worker's five attempts and 90s lease. Give a due item
-- one full lease of queueing time unless no further attempts remain.
create function lab60.pending_at(at_time timestamptz)
returns table(posts integer, writes integer)
language sql stable set search_path=pg_catalog as $$
  select (select count(*)::int from public.inbox
            where sent is null and (
              sending is not null or legacy_hold or
              (suppressed_at is null and (
                attempts is null or next_try is null or
                (attempts >= 5 and next_try <= at_time) or
                next_try <= at_time - interval '90 seconds'
              )))) as posts,
         (select count(*)::int from lab60.write_states where state='writing') as writes;
$$;

-- Keep the socket and queue evidence that existed when the DB pulse arrived.
create function lab60.capture() returns trigger
language plpgsql set search_path=pg_catalog as $$
begin
  insert into lab60.sample
    select new.seq,s.generation,s.connected,p.posts,p.writes
    from lab60.pending_at(new.observed) p left join lab60.socket s on s.boot=new.boot
      and s.observed between new.observed-interval '30 seconds' and new.observed;
  return new;
end;
$$;
create trigger sample_service after insert on lab26.pulse
  for each row execute function lab60.capture();

-- A missing row breaks the run. A new socket generation starts its own run,
-- even if a brief disconnect occurred entirely between two DB pulses.
create view lab60.timeline as
with observations as (
  select p.*,s.connected,s.posts,s.writes,s.generation,
    lag(p.observed) over w as prev,lag(p.boot) over w as prev_boot,
    lag(s.generation) over w as prev_generation
  from lab26.pulse p left join lab60.sample s using(seq)
  window w as (order by p.seq)
)
select *,case
  when connected is distinct from true or posts<>0 or writes<>0 then seq+1
  when boot is distinct from prev_boot or generation is distinct from prev_generation
    or observed<prev or observed-prev>interval '90 seconds'
    or date_trunc('minute',observed at time zone 'UTC')>
       date_trunc('minute',prev at time zone 'UTC')+interval '1 minute'
    then seq
end as reset_at
from observations;

create function lab60.report(at_time timestamptz, server_start timestamptz)
returns table(db_state text, service_state text, clean_samples bigint, clean_seconds bigint,
              missing bigint, offline bigint, pending_posts integer, pending_writes integer)
language sql stable set search_path=pg_catalog as $$
  with history as (
    select *,max(reset_at) over () as start_seq from lab60.timeline
  ), summary as (
    select count(*) filter(where seq>=start_seq) as samples,
      coalesce(floor(extract(epoch from
        max(observed) filter(where seq>=start_seq)-min(observed) filter(where seq>=start_seq)))::bigint,0) as elapsed,
      count(*) filter(where connected is null) as missing,
      count(*) filter(where not connected) as offline
    from history
  ), latest as (select * from history order by seq desc limit 1)
  select db.state,case
    when db.state in ('empty','restarted','stale','clock_error') then db.state
    when l.connected is null or s.singleton is null then 'missing'
    when not l.connected or not s.connected then 'offline'
    when l.posts+l.writes>0 or p.posts+p.writes>0 then 'unconfirmed'
    when l.generation<>s.generation then 'reconnected'
    when db.state='coverage_24h' and h.elapsed>=86400 and h.samples>=1441 then 'sampled_24h'
    else 'collecting' end,
    h.samples,h.elapsed,h.missing,h.offline,p.posts,p.writes
  from lab26.report(at_time,server_start) db cross join summary h cross join lab60.pending_at(at_time) p
  left join latest l on true
  left join lab60.socket s on s.boot=server_start
    and s.observed between at_time-interval '30 seconds' and at_time;
$$;
create function lab60.current_report()
returns table(db_state text, service_state text, clean_samples bigint, clean_seconds bigint,
              missing bigint, offline bigint, pending_posts integer, pending_writes integer)
language sql stable security definer set search_path=pg_catalog as $$
  select * from lab60.report(statement_timestamp(),pg_postmaster_start_time());
$$;
revoke execute on function lab60.pending_at(timestamptz), lab60.capture(), lab60.report(timestamptz,timestamptz),
  lab60.current_report() from public;
grant usage on schema lab60 to workflow;
grant execute on function lab60.current_report() to workflow;
