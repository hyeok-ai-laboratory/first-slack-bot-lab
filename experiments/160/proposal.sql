-- Install after #150 and #154 in the isolated, single-source socket fixture.
create schema lab160;
create view lab160.delivered as
select * from public.inbox
where sent is not null and sending is null and receipt_verified
  and not legacy_hold and suppressed_at is null and event_ts<response_ts;

create view lab160.checked as
select e.id,r.id as root_id,e.actor,e.thread,b.source,b.revision,n.decision as quote,
  p.state,e.reply,e.reply_snapshot,c.citation,b.edited
from public.inbox e
join lab54.binding b using(scope)
join public.proposal p on (p.scope,p.thread,p.actor)=(e.scope,e.thread,e.actor)
join lab160.delivered r on (r.scope,r.thread,r.actor)=(p.scope,p.thread,p.actor)
  and r.intent='preview' and r.event_ts=r.thread and r.response_ts<e.event_ts
join lab16.citable n on (n.id,n.revision)=(b.source,b.revision)
cross join lateral (select '확정 회의록 “'||n.decision||'” · https://www.notion.so/'||b.note as citation) c
where b.style='single' and e.intent='why' and e.sent is null and e.sending is null
  and not e.receipt_verified and e.response_ts is null and not e.legacy_hold and e.suppressed_at is null
  and not exists(select from public.inbox x where (x.scope,x.thread)=(e.scope,e.thread)
    and x.event_ts=x.thread and x.id<>r.id)
  and r.reply_snapshot=p.snapshot
  and p.snapshot=jsonb_build_object('name',b.source,'quote',n.decision,
    'noteTime',b.edited,'taskTime',p.snapshot->>'taskTime',
    'before',p.snapshot->>'before','after',p.snapshot->>'after')
  and length(p.snapshot->>'taskTime')>0 and p.snapshot->>'before'<>p.snapshot->>'after'
  and n.decision=b.source||' → '||(p.snapshot->>'after')
  and r.reply=b.source||' · '||(p.snapshot->>'before')||' → '||(p.snapshot->>'after')||
    E'\n'||c.citation||E'\n30분 안에 이 스레드에서 봇을 멘션해 승인, 보류, 수정 요청, 반려 중 하나를 입력하세요.'
  and ((p.state='pending' and p.created>clock_timestamp()-interval '30 minutes'
        and e.reply_snapshot=p.snapshot)
    or (p.state='applied' and exists(select from lab160.delivered a
        where (a.scope,a.thread,a.actor)=(p.scope,p.thread,p.actor)
          and a.intent='approve' and r.response_ts<a.event_ts and a.response_ts<e.event_ts
          and a.reply_snapshot=p.snapshot||jsonb_build_object(
            'before',p.snapshot->>'after','taskTime',a.reply_snapshot->>'taskTime')
          and length(a.reply_snapshot->>'taskTime')>0
          and (e.reply_snapshot is null or a.reply_snapshot=e.reply_snapshot)
          and a.reply='재조회 확인 · '||b.source||' 상태 '||(p.snapshot->>'after'))));

create view lab160.proposal_requests as
select id,root_id,actor,thread,source,revision,quote
from lab160.checked where reply_snapshot is not null
  and reply=citation||' · '||edited||E'\n변경 사유 미확인 · 결정 내용만 확인했습니다.';

create or replace view lab154.requests as
select * from lab54.lookup_requests union all select * from lab160.proposal_requests;

-- Keep the original matcher and require the same proof again on the final claim.
create or replace view lab54.candidates as
select v.id from lab154.requests v
cross join lateral lab50.answer(v.id,'CLABONLY',v.thread,v.actor) a
where a.status='verified' and (a.source,a.revision,a.quote)=(v.source,v.revision,v.quote);

create function lab160.lock_receipts() returns trigger language plpgsql as $$
begin
  perform 1 from public.inbox where scope=old.scope and thread=old.thread
    and intent in ('preview','approve') order by id for share;
  return new;
end;
$$;
create trigger lock_receipts before update of sending on public.inbox
for each row when (new.sending is not null and old.intent='why'
  and (old.reply_snapshot is null or not (old.reply_snapshot ? 'lookup'))) execute function lab160.lock_receipts();
