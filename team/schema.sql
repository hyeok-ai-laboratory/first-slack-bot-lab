create table if not exists inbox (
 id text primary key, scope text not null, actor text not null, thread text not null,
 intent text not null, received timestamptz default now(), next_try timestamptz default now(),
 attempts int default 0, reply text, sent timestamptz
);
alter table inbox add column if not exists event_ts text;
alter table inbox add column if not exists response_ts text;
-- Pre-upgrade replies have no evidence of the channel returned by Slack.
alter table inbox add column if not exists receipt_verified boolean not null default false;
alter table inbox add column if not exists reply_snapshot jsonb;
alter table inbox add column if not exists sending timestamptz;
alter table inbox add column if not exists suppressed_at timestamptz;
-- Run only on the first upgrade. A normal restart must preserve new retries.
do $upgrade$
begin
  begin
    alter table inbox add column legacy_hold boolean not null default false;
  exception when duplicate_column then
    return;
  end;
  update inbox set legacy_hold=true
    where sent is null and sending is null and
      (attempts is distinct from 0 or reply is not null or
       reply_snapshot is not null or response_ts is not null);
end
$upgrade$;
create index if not exists pending on inbox(scope,next_try) where sent is null;
create table if not exists proposal (
 scope text not null, thread text not null, actor text not null, snapshot jsonb not null,
 state text not null default 'pending', created timestamptz default now(), primary key(scope,thread)
);
create unique index if not exists one_write on proposal(scope) where state='writing';
alter table proposal add column if not exists review_ts text;

-- One dedicated database, one Socket Mode consumer. No workspace identifiers.
create table if not exists socket_health (
 singleton boolean primary key check(singleton),
 observed timestamptz not null,
 boot timestamptz not null,
 connected boolean not null,
 generation bigint not null
);
alter table inbox add column if not exists command jsonb;
create table if not exists reservations (
 id serial primary key, scope text not null, actor text not null, thread text not null,
 kind text not null check(kind in ('일정','알림')), title text not null, due timestamptz not null,
 every_days int not null check(every_days in (0,1,7)),
 audience text not null check(audience in ('personal','channel')),
 rev int not null default 1, active boolean not null default true, queued boolean not null default false
);
create index if not exists upcoming on reservations(scope,due) where active;
create table if not exists task_requests (
 scope text not null, thread text not null, actor text not null, event_id text not null,
 request_key uuid not null default gen_random_uuid(), snapshot jsonb not null,
 state text not null default 'pending', created timestamptz not null default now(),
 primary key(scope,thread), unique(request_key)
);
-- A prepared schedule reply from an earlier policy may include a private title.
alter table inbox add column if not exists channel_checked boolean not null default false;

-- A single receiver owns this test database. No payloads or identifiers in samples.
create table if not exists bot_sample (
 seq bigint generated always as identity primary key,
 observed timestamptz not null, boot timestamptz not null, generation bigint,
 link text not null, posts bigint not null, writes bigint not null
);
create or replace view bot_now as
 select t.observed, t.boot, s.generation,
 case when s.boot is distinct from t.boot or
           s.observed not between t.observed - interval '30 seconds' and t.observed
        then 'missing'
      when s.connected then 'connected' else 'offline' end as link,
 (select count(*) from inbox
  where sent is null and (sending is not null or legacy_hold or
    (suppressed_at is null and (attempts is null or next_try is null or
      (attempts>=5 and next_try<=t.observed) or next_try<=t.observed-interval '90 seconds')))) as posts,
 (select count(*) from proposal where state='writing')+
 (select count(*) from task_requests where state='writing') as writes
 from (select clock_timestamp() as observed,pg_postmaster_start_time() as boot) t
 left join socket_health s on s.singleton;

create or replace function record_bot_sample() returns boolean language plpgsql as $$
declare
  previous bot_sample%rowtype;
  current_state bot_now%rowtype;
begin
  lock table bot_sample in share row exclusive mode;
  select * into previous from bot_sample order by seq desc limit 1;
  select * into strict current_state from bot_now;
  if previous.boot=current_state.boot and current_state.observed>=previous.observed and
     date_trunc('minute',previous.observed at time zone 'UTC') =
     date_trunc('minute',current_state.observed at time zone 'UTC') then
    return false;
  end if;
  insert into bot_sample(observed,boot,generation,link,posts,writes) select current_state.*;
  return true;
end;
$$;
revoke execute on function record_bot_sample() from public;

-- Use receipt order, including when the clock moves backwards.
create or replace view bot_window as
with steps as (
 select *,lag(observed) over w as prior_time,
   lag(boot) over w as prior_boot, lag(generation) over w as prior_generation
 from bot_sample window w as (order by seq)
), bounds as (
 select *,case
   when link<>'connected' or generation is null or posts>0 or writes>0 then seq+1
   when boot is distinct from prior_boot or generation is distinct from prior_generation
     or observed-prior_time > interval '90 seconds'
     or date_trunc('minute',observed at time zone 'UTC') <>
        date_trunc('minute',prior_time at time zone 'UTC') + interval '1 minute'
     then seq end as restart_at
 from steps
), recent as (
 select min(observed) as clean_since,count(*) as samples,coalesce(floor(extract(epoch from max(observed)-min(observed)))::bigint,0) as seconds
 from bounds where seq >= (select max(restart_at) from bounds)
), last_record as (select * from steps order by seq desc limit 1)
select case
 when l.seq is null then 'empty'
 when l.boot<>n.boot then 'restarted'
 when l.observed>n.observed then 'clock_error'
 when n.observed-l.observed>interval '90 seconds' then 'stale'
 when n.link<>'connected' then n.link
 when l.link<>'connected' then l.link
 when n.posts+n.writes+l.posts+l.writes>0 then 'unconfirmed'
 when n.generation is distinct from l.generation then 'reconnected'
 when r.samples>=1441 and r.seconds>=86400 then 'sampled_24h'
 else 'collecting' end as state,
 l.observed as latest, r.samples as clean_samples, r.seconds as clean_seconds,
 n.posts as pending_posts, n.writes as pending_writes, r.clean_since, n.observed as checked_at
from bot_now n cross join recent r left join last_record l on true;

-- Preserve the existing interface so a previous receiver can recreate its view.
create or replace view bot_observation as
select state,latest,clean_samples,clean_seconds,pending_posts,pending_writes from bot_window;

create table if not exists note_history (
 scope text not null, edited timestamptz not null, decision text not null,
 conflicted boolean not null default false, primary key(scope,edited)
);
create table if not exists note_sync (
 scope text primary key, checked timestamptz not null, outcome text not null,
 newest timestamptz, withdrawn boolean not null default false,
 scheduled_at timestamptz, scheduled_result text
);
-- No verified continuity for history imported from an older receiver.
alter table note_sync add column if not exists comparable_from timestamptz;

-- The receiver updates an existing row after marking it 'reading'.
-- Keep only the current run, never infer earlier successes during upgrade.
alter table note_sync add column if not exists run_since timestamptz;
alter table note_sync add column if not exists run_samples bigint not null default 0;

create or replace function note_run() returns trigger language plpgsql as $$
begin
  if new.scope<>old.scope or new.outcome not in ('reading','ready') or
     new.scheduled_at is null or new.scheduled_result is distinct from 'ready' then
    new.run_since=null;
    new.run_samples=0;
  elsif new.scheduled_at is distinct from old.scheduled_at and new.outcome='ready' then
    if old.run_since is not null and new.scheduled_at-old.scheduled_at<=interval '90 seconds'
       and date_trunc('minute',new.scheduled_at at time zone 'UTC') =
           date_trunc('minute',old.scheduled_at at time zone 'UTC')+interval '1 minute' then
      new.run_samples=old.run_samples+1;
    else
      new.run_since=new.scheduled_at;
      new.run_samples=1;
    end if;
  end if;
  return new;
end;
$$;
create or replace trigger note_run_update before update on note_sync
  for each row execute function note_run();

-- Single receiver per database. Query only the configured scope.
create or replace view joint_observation as
with coverage as (
 select n.scope,b.state as receiver,n.outcome,n.scheduled_at,n.run_samples,
   n.scheduled_at between b.checked_at-interval '90 seconds' and b.checked_at as timely,
   case when n.run_since is null or b.clean_since is null then 0 else
     greatest(0,floor(extract(epoch from
       least(n.scheduled_at,b.latest)-greatest(n.run_since,b.clean_since))))::bigint
   end as overlap_seconds
 from note_sync n cross join bot_window b
)
select *,coalesce(receiver='sampled_24h' and outcome='ready' and timely
  and run_samples>=1441 and overlap_seconds>=86400,false) as sampled_24h
from coverage;

-- One explicit destination thread per receiver scope. A new subscription
-- invalidates all earlier occurrences, including queued recovery messages.
create table if not exists note_watch (
 scope text primary key, request_id text not null references inbox(id),
 event_ts text not null, occurrence uuid, failing boolean not null default false
);

-- Commit the transition and its new inbox row with the collection result.
-- Reading, withdrawal and ambiguous results are not evidence of recovery.
create or replace function queue_note_transition() returns trigger language plpgsql as $$
declare
  subscription inbox%rowtype;
  incident uuid;
  failed boolean := new.outcome='unavailable';
begin
  select i.* into subscription from note_watch w join inbox i on i.id=w.request_id
    where w.scope=new.scope and w.failing<>failed and i.scope=w.scope
      and i.intent='watch_on' and i.receipt_verified and i.sent is not null
      and i.suppressed_at is null and not i.legacy_hold;
  if not found then return new; end if;
  update note_watch set failing=failed,
    occurrence=case when failed then gen_random_uuid() else occurrence end
    where scope=new.scope and request_id=subscription.id and failing<>failed
    returning occurrence into incident;
  if incident is null then return new; end if;
  if failed or exists(select 1 from inbox where id='urgent:'||incident
      and intent='urgent' and scope=new.scope and actor=subscription.actor
      and thread=subscription.thread and sent is not null and receipt_verified
      and not legacy_hold and suppressed_at is null) then
    insert into inbox(id,scope,actor,thread,intent)
    select kind||':'||incident,new.scope,subscription.actor,subscription.thread,kind
      from (select case when failed then 'urgent' else 'recovery' end as kind) k;
  end if;
  return new;
end;
$$;
create or replace trigger note_transition after update of outcome on note_sync
  for each row when (new.outcome in ('ready','unavailable'))
  execute function queue_note_transition();

-- In paired mode a partial read must not erase a newer withdrawal or conflict.
create table if not exists note_guard (
 scope text not null, page text not null, edited timestamptz not null,
 decision text, conflicted boolean not null default false,
 primary key(scope,page)
);
