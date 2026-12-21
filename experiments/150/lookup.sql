-- Disposable #147 receiver only. No additional access for the workflow role.
alter view lab54.candidates rename to proposal_candidates;
create view lab54.candidates as
select id from lab54.proposal_candidates
union all
select e.id
from public.inbox e
join lab54.binding b using(scope)
join public.inbox r on r.id=e.reply_snapshot->>'lookup'
  and (r.scope,r.thread,r.actor)=(e.scope,e.thread,e.actor)
cross join lateral lab50.answer(e.id,'CLABONLY',e.thread,e.actor) a
where e.intent='why' and e.sent is null and e.sending is null
  and e.response_ts is null and not e.receipt_verified
  and not e.legacy_hold and e.suppressed_at is null
  and r.intent='evidence' and r.event_ts=r.thread and r.sent is not null
  and r.receipt_verified and r.response_ts<e.event_ts
  and not r.legacy_hold and r.suppressed_at is null
  and r.reply_snapshot=e.reply_snapshot and r.command->>'name'=a.source
  and not exists(select 1 from public.proposal p where (p.scope,p.thread)=(r.scope,r.thread))
  and a.status='verified' and (a.source,a.revision)=(b.source,b.revision)
  and e.reply_snapshot#>>'{evidence,noteTime}'=b.edited
  and e.reply_snapshot#>>'{evidence,quote}'=a.quote
  and e.reply_snapshot#>>'{evidence,name}'=a.source
  and case when b.style='paired' then
    e.reply_snapshot#>>'{evidence,checkTime}'=b.other_edited
    and exists(select 1 from lab16.citable n where n.id='B'
      and n.revision=b.other_revision and n.decision=a.quote)
  else b.style='single' and not ((e.reply_snapshot->'evidence') ? 'checkTime') end
  and r.reply='확정 회의록 “'||a.quote||'” · https://www.notion.so/'||b.note||' · '||b.edited||
    case when b.style='paired' then
      E'\n일치한 대조 회의록 · https://www.notion.so/'||b.other_note||' · '||b.other_edited
    else '' end
  and e.reply=r.reply||E'\n변경 사유 미확인 · 결정 내용만 확인했습니다.';

-- Lock the delivered root before the existing verify_citation trigger rechecks the view.
create function lab54.lock_lookup() returns trigger language plpgsql as $$
begin
  perform 1 from public.inbox where id=old.reply_snapshot->>'lookup' for share;
  return new;
end;
$$;
create trigger lock_lookup before update of sending on public.inbox
for each row when (new.sending is not null and old.intent='why' and old.reply_snapshot ? 'lookup')
execute function lab54.lock_lookup();
