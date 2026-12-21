-- One receiver per DB. Install before opening the Socket Mode connection.
begin;
select pg_advisory_xact_lock(203006);
create table if not exists public.bot_write_control (
  singleton boolean primary key check (singleton),
  scope text not null check (scope <> ''),
  revision bigint not null check (revision > 0),
  paused boolean not null,
  changed_at timestamptz not null
);
-- Existing versions of the receiver skip the write when a reply already exists.
create or replace function public.stop_pending_approvals() returns void
language sql set search_path=pg_catalog as $$
  update public.inbox set reply='승인 전환으로 이 요청을 중단했습니다. 기존 반영 여부는 결과로 확인하세요.'
  where intent='approve' and reply is null and sent is null and sending is null
    and not receipt_verified and response_ts is null and not legacy_hold and suppressed_at is null;
$$;
revoke execute on function public.stop_pending_approvals() from public;
-- A different team, channel or Notion target must never inherit permission.
create or replace function public.bind_approval_scope(target_scope text)
returns void language plpgsql set search_path=pg_catalog as $$
begin
  perform pg_advisory_xact_lock(203006);
  insert into public.bot_write_control as c(singleton,scope,revision,paused,changed_at)
    values(true,target_scope,1,true,clock_timestamp())
    on conflict(singleton) do update set scope=excluded.scope,revision=c.revision+1,
      paused=true,changed_at=clock_timestamp() where c.scope<>excluded.scope;
  if (select paused from public.bot_write_control where singleton) then
    perform public.stop_pending_approvals();
  end if;
end;
$$;
revoke execute on function public.bind_approval_scope(text) from public;

-- Hold the shared row lock until the socket's INSERT commits.
create or replace function public.guard_approval() returns trigger
language plpgsql set search_path=pg_catalog as $$
declare c public.bot_write_control;
begin
  select * into c from public.bot_write_control where singleton for share;
  if c.paused is false and new.scope=c.scope and new.event_ts ~ '^[0-9]{10}[.][0-9]{6}$' then
    if new.event_ts::numeric > extract(epoch from c.changed_at)
       and new.event_ts::numeric <= extract(epoch from clock_timestamp()) then
      return new;
    end if;
  end if;
  new.reply := '승인 중지 또는 전환으로 이 요청을 실행하지 않습니다. 기존 반영 여부는 결과로 확인하세요.';
  return new;
end;
$$;
revoke execute on function public.guard_approval() from public;
create or replace trigger guard_approval before insert on public.inbox
  for each row when (new.intent='approve') execute function public.guard_approval();
alter table public.inbox enable trigger guard_approval;

create or replace function public.approval_guard_ready() returns boolean
language sql stable set search_path=pg_catalog as $$
  select exists(select 1 from pg_trigger
    where tgrelid='public.inbox'::regclass and tgname='guard_approval'
      and tgfoid='public.guard_approval()'::regprocedure and tgenabled in ('O','A'));
$$;

create or replace function public.switch_approvals(expected bigint, stop_writes boolean)
returns text language plpgsql set search_path=pg_catalog as $$
declare next_revision bigint;
begin
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'read committed required';
  end if;
  -- Same lock as pendingEvent; do not claim success on a timeout.
  perform pg_advisory_xact_lock(203006);
  if not stop_writes and not public.approval_guard_ready() then
    raise exception 'approval guard unavailable';
  end if;
  perform 1 from public.bot_write_control where singleton and revision=expected for update;
  if not found then return 'conflict'; end if;
  perform public.stop_pending_approvals();
  update public.bot_write_control set revision=revision+1, paused=stop_writes,
    changed_at=clock_timestamp() where singleton returning revision into next_revision;
  return (case when stop_writes then 'paused ' else 'enabled ' end) || next_revision;
end;
$$;
revoke execute on function public.switch_approvals(bigint,boolean) from public;
commit;
