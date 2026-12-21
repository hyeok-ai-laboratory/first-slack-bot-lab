-- Disposable #54 lab only. This action can neither claim a message nor
-- declare an attempted delivery successful. A new ticket cannot be reused.
create schema lab114;
create function lab114.retire() returns integer
language sql security definer set search_path=pg_catalog as $$
  with stale as (
    select e.id
    from public.inbox e
    join lab54.binding b using(scope)
    join lab50.question q on q.event_id=e.id and q.thread=e.thread and q.actor=e.actor
    cross join lab16.sync s
    where q.matched and q.channel='CLABONLY' and q.ticket<s.ticket
      and q.source=b.source and q.revision=b.revision
      and e.intent='why' and e.reply is not null
      -- A lookup carries nested evidence. Never fall back to legacy fields on a mixed row.
      and case when e.reply_snapshot ?| array['lookup','evidence'] then exists (
        select 1 from public.inbox r
        join lab50.root l on l.thread=r.thread and l.actor=r.actor
        where r.id=e.reply_snapshot->>'lookup' and r.intent='evidence'
          and (r.scope,r.thread,r.actor)=(e.scope,e.thread,e.actor)
          and (l.channel,l.source,l.revision,l.quote)=(q.channel,q.source,q.revision,q.quote)
          and r.sent is not null and r.sending is null and r.receipt_verified
          and r.event_ts=r.thread and r.response_ts<e.event_ts
          and r.suppressed_at is null and not r.legacy_hold
          and r.command->>'name'=q.source and r.reply_snapshot=e.reply_snapshot
          and not (e.reply_snapshot ?| array['noteTime','quote'])
          and e.reply_snapshot#>>'{evidence,name}'=q.source
          and e.reply_snapshot#>>'{evidence,noteTime}'=b.edited
          and e.reply_snapshot#>>'{evidence,quote}'=q.quote
          and case when b.style='paired' then e.reply_snapshot#>>'{evidence,checkTime}'=b.other_edited
                   else b.style='single' and not ((e.reply_snapshot->'evidence') ? 'checkTime') end
          and r.reply='확정 회의록 “'||q.quote||'” · https://www.notion.so/'||b.note||' · '||b.edited||
            case when b.style='paired' then
              E'\n일치한 대조 회의록 · https://www.notion.so/'||b.other_note||' · '||b.other_edited
            else '' end
          and e.reply=r.reply||E'\n변경 사유 미확인 · 결정 내용만 확인했습니다.'
          and not exists(select 1 from public.proposal p where (p.scope,p.thread)=(r.scope,r.thread))
        for share of r skip locked
      ) else e.reply_snapshot->>'noteTime'=b.edited and e.reply_snapshot->>'quote'=q.quote end
      and e.sent is null and e.sending is null and e.response_ts is null
      and not e.receipt_verified and not e.legacy_hold and e.suppressed_at is null
    order by e.id limit 50 for update of e skip locked
  ), closed as (
    update public.inbox e set suppressed_at=statement_timestamp()
    from stale where stale.id=e.id returning e.id
  )
  select count(*)::integer from closed;
$$;
revoke execute on function lab114.retire() from public;
grant usage on schema lab114 to workflow;
grant execute on function lab114.retire() to workflow;
