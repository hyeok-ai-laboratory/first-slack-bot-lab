create table if not exists inbox (
 id text primary key, scope text not null, actor text not null, thread text not null,
 intent text not null, received timestamptz default now(), next_try timestamptz default now(),
 attempts int default 0, reply text, sent timestamptz
);
alter table inbox add column if not exists event_ts text;
alter table inbox add column if not exists response_ts text;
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
create table if not exists team_cache (
 scope text not null, source text not null, docs jsonb not null, observed timestamptz not null,
 ok boolean not null, primary key(scope,source)
);
create table if not exists calendar_requests (
 scope text not null,thread text not null,actor text not null,event_id text not null,
 snapshot jsonb not null,state text not null default 'pending',created timestamptz default now(),
 primary key(scope,thread)
);
