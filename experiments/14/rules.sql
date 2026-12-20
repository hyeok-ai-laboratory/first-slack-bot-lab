-- Disposable scenario. The test driver owns time, quota and incident changes.
create schema lab14;
create table lab14.scenario (
  singleton boolean primary key check (singleton),
  observed_at timestamptz not null,
  free_remaining integer not null check (free_remaining = 0)
);
insert into lab14.scenario values (true,'2030-01-01 09:00+09',0);
create table lab14.task (
  id text primary key,
  state text not null check (state in ('open','done','held')),
  remind_at timestamptz not null
);
insert into lab14.task values
 ('due','open','2030-01-01 09:00+09'),
 ('future','open','2030-01-01 09:01+09'),
 ('closed','done','2030-01-01 08:00+09'),
 ('paused','held','2030-01-01 08:00+09');
create table lab14.incident (
  id text primary key,
  started_at timestamptz not null,
  ended_at timestamptz check (ended_at >= started_at)
);
insert into lab14.incident values ('outage','2030-01-01 08:59+09',null);
create table lab14.candidate (
  kind text check (kind in ('reminder','urgent','recovery')),
  subject text,
  occurrence timestamptz,
  primary key (kind,subject,occurrence)
);

create function lab14.tick() returns table (
  open_tasks integer, ai_state text, added integer
) language sql security definer set search_path = pg_catalog as $$
  with due as (
    select 'reminder' as kind, t.id, t.remind_at as occurrence
    from lab14.task t cross join lab14.scenario s
    where t.state = 'open' and t.remind_at <= s.observed_at
    union all
    select 'urgent', i.id, i.started_at
    from lab14.incident i cross join lab14.scenario s
    where i.started_at <= s.observed_at and (i.ended_at is null or i.ended_at > s.observed_at)
    union all
    select 'recovery', i.id, i.started_at
    from lab14.incident i cross join lab14.scenario s
    where i.ended_at <= s.observed_at and exists (
      select 1 from lab14.candidate c where c.kind='urgent'
        and c.subject=i.id and c.occurrence=i.started_at
    )
  ), saved as (
    insert into lab14.candidate select * from due order by kind,id,occurrence
    on conflict do nothing returning kind
  )
  select (select count(*)::int from lab14.task where state='open'),
    case when s.free_remaining=0 then 'waiting' end,
    (select count(*)::int from saved)
  from lab14.scenario s;
$$;
revoke all on function lab14.tick() from public;
create role workflow login;
grant usage on schema lab14 to workflow;
grant execute on function lab14.tick() to workflow;
