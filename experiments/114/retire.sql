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
      and e.reply_snapshot->>'noteTime'=b.edited and e.reply_snapshot->>'quote'=q.quote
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
