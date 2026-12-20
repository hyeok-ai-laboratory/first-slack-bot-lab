-- Disposable lab only. The fixture owner maps a single test scope to a
-- known note version. Never infer that mapping from Slack text.
create schema lab54;
create table lab54.binding (
  singleton boolean primary key check(singleton),
  scope text unique not null,
  note text not null,
  edited text not null,
  source text not null,
  revision integer not null
);
create view lab54.candidates as
  select e.id
  from public.inbox e
  join lab54.binding b using(scope)
  join public.proposal p on (p.scope,p.thread,p.actor)=(e.scope,e.thread,e.actor)
  cross join lateral lab50.answer(e.id,'CLABONLY',e.thread,e.actor) a
  where e.intent='why' and e.sent is null and e.sending is null
    and not e.legacy_hold and e.suppressed_at is null
    and a.status='verified' and (a.source,a.revision)=(b.source,b.revision)
    and p.snapshot->>'noteTime'=b.edited and p.snapshot->>'quote'=a.quote
    and p.snapshot->>'name'=a.source
    and e.reply_snapshot->>'noteTime'=b.edited and e.reply_snapshot->>'quote'=a.quote
    and e.reply_snapshot->>'name'=a.source
    and e.reply='확정 회의록 “'||a.quote||'” · https://www.notion.so/'||b.note
    and ((p.state in ('pending','unchanged') and e.reply_snapshot=p.snapshot
            and p.created>clock_timestamp()-interval '30 minutes')
      or (p.state='applied' and e.reply_snapshot->>'before'=p.snapshot->>'after'));
revoke execute on function lab50.answer(text,text,text,text) from workflow;
grant usage on schema lab54 to workflow;
create function lab54.pending() returns table(id text)
language sql security definer set search_path=pg_catalog as $$
  select id from lab54.candidates;
$$;
revoke execute on function lab54.pending() from public;
grant execute on function lab54.pending() to workflow;

-- The sender claims a row by updating only sending and checks rowCount.
-- A failed check cancels the UPDATE; never fabricate a delivery receipt.
create function lab54.guard() returns trigger language plpgsql as $$
begin
  if (to_jsonb(new)-'sending') is distinct from (to_jsonb(old)-'sending')
     or old.sending is not null then return null; end if;
  perform 1 from lab16.sync for share;
  perform 1 from lab50.root where thread=old.thread for share;
  perform 1 from public.proposal where scope=old.scope and thread=old.thread for share;
  if exists(select from lab54.candidates where id=old.id) then return new; end if;
  return null;
end;
$$;
create trigger verify_citation before update of sending on public.inbox
for each row when (new.sending is not null and (old.intent='why' or new.intent='why'))
execute function lab54.guard();
