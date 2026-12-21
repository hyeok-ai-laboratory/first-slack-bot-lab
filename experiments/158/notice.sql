-- Only in the disposable single-channel receiver. No new citation candidates.
create view lab54.lookup_notices as
select e.id
from public.inbox e
join lab54.binding b using(scope)
join public.inbox r on (r.scope,r.thread,r.actor)=(e.scope,e.thread,e.actor)
where e.intent='why' and e.sent is null and e.sending is null
  and e.response_ts is null and not e.receipt_verified
  and not e.legacy_hold and e.suppressed_at is null
  and e.reply_snapshot is null and r.reply_snapshot is null
  and e.reply='미확인 — 확정 회의록과 업무 상태를 확인해 주세요.' and r.reply=e.reply
  and r.intent='evidence' and r.event_ts=r.thread and r.sent is not null
  and r.sending is null and r.receipt_verified and r.response_ts<e.event_ts
  and not r.legacy_hold and r.suppressed_at is null
  and not exists(select from public.proposal p where (p.scope,p.thread)=(e.scope,e.thread))
  and not exists(select from lab50.question q where q.event_id=e.id)
  and not exists(select from public.inbox x where (x.scope,x.thread)=(e.scope,e.thread)
    and x.event_ts=x.thread and x.id<>r.id);

create or replace view lab54.notices as select id from lab54.lookup_notices;

create function lab54.lock_notice() returns trigger language plpgsql as $$
begin
  perform 1 from public.inbox where scope=old.scope and thread=old.thread and event_ts=thread
    and intent='evidence' for share;
  return new;
end;
$$;
create trigger lock_notice before update of sending on public.inbox
for each row when (new.sending is not null and old.intent='why' and old.reply_snapshot is null)
execute function lab54.lock_notice();
