-- Disposable #32 cluster, one receiver. Install while the receiver is stopped.
begin;
lock table lab32.control in access exclusive mode;
-- A reply prevents processEvent in #109 from initiating a new write. Do not
-- replace an already recorded result, a lost receipt or an old hold.
create or replace function lab32.stop_pending() returns void
language sql set search_path=pg_catalog as $$
  update public.inbox set reply='승인 중지 또는 전환으로 이 요청을 실행하지 않습니다. 기존 반영 여부는 결과로 확인하세요.'
  where intent='approve' and reply is null and sent is null and sending is null
    and not receipt_verified and response_ts is null and not legacy_hold and suppressed_at is null;
$$;
revoke execute on function lab32.stop_pending() from public;

-- Preserve a prior interval, including its exact lower bound.
do $install$
begin
  if not exists (select 1 from pg_attribute where attrelid='lab32.control'::regclass
      and attname='changed_at' and not attisdropped) then
    alter table lab32.control add column changed_at timestamptz not null default clock_timestamp();
    perform lab32.stop_pending();
  elsif not exists (select 1 from lab32.control where singleton and not paused) then
    perform lab32.stop_pending();
  end if;
end;
$install$;

-- An approval is valid only within the current enabled interval. Row locks
-- keep a concurrent pause from missing an insert that has not committed.
create or replace function lab32.guard_incoming() returns trigger
language plpgsql security definer set search_path=pg_catalog as $$
declare c lab32.control;
begin
  select * into c from lab32.control where singleton for share;
  if c.paused is false and new.event_ts ~ '^[0-9]{10}[.][0-9]{6}$' then
    if new.event_ts::numeric > extract(epoch from c.changed_at)
      and new.event_ts::numeric <= extract(epoch from clock_timestamp()) then
      return new;
    end if;
  end if;
  new.reply := '승인 중지 또는 전환으로 이 요청을 실행하지 않습니다. 기존 반영 여부는 결과로 확인하세요.';
  return new;
end;
$$;
revoke execute on function lab32.guard_incoming() from public;
create or replace trigger guard_incoming before insert on public.inbox
  for each row when (new.intent='approve') execute function lab32.guard_incoming();

-- Same session lock as pendingEvent. Only acknowledge a transition once the
-- existing decision completes. A timeout does not imply that pause succeeded.
create or replace function lab32.change(expected bigint, stop_writes boolean)
returns bigint language plpgsql security definer set search_path=pg_catalog as $$
declare next_revision bigint;
begin
  -- Pending inserts that committed while the UPDATE waited must be visible.
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'read committed required' using errcode='25000';
  end if;
  perform pg_advisory_xact_lock(203006);
  -- UPDATE may evaluate clock_timestamp() before waiting for the row.
  -- Sample the new boundary only after both the lock and the pending sweep.
  perform 1 from lab32.control where singleton and revision=expected for update;
  if not found then return null; end if;
  perform lab32.stop_pending();
  update lab32.control set revision=revision+1, paused=stop_writes, changed_at=clock_timestamp()
    where singleton and revision=expected returning revision into next_revision;
  return next_revision;
end;
$$;
commit;
