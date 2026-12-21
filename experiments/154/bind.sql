-- Disposable single-channel lab. No caller-supplied thread, actor or evidence.
create schema lab154;
create view lab154.requests as select * from lab54.lookup_requests;
create function lab154.bind_questions() returns integer
language plpgsql security definer set search_path=pg_catalog as $$
declare
  current_ticket bigint;
  candidate record;
  added integer := 0;
begin
  select ticket into current_ticket from lab16.sync where singleton and state='ready' for share;
  if not found then return 0; end if;
  for candidate in
    select v.* from lab154.requests v
    join public.inbox e on e.id=v.id
    join public.inbox r on r.id=v.root_id
    where not exists(select 1 from lab50.question q where q.event_id=v.id)
      and not exists(select 1 from lab50.root old where old.thread=v.thread
        and (not old.active or (old.channel,old.actor,old.source,old.revision,old.quote)
            is distinct from ('CLABONLY',v.actor,v.source,v.revision,v.quote)))
    order by v.thread,v.id limit 50 for update of e skip locked for share of r skip locked
  loop
    insert into lab50.root(channel,thread,actor,source,revision,quote)
      values('CLABONLY',candidate.thread,candidate.actor,candidate.source,candidate.revision,candidate.quote)
      on conflict(thread) do nothing;
    insert into lab50.question(event_id,channel,thread,actor,ticket,source,revision,quote)
      select candidate.id,t.channel,t.thread,t.actor,current_ticket,t.source,t.revision,t.quote
      from lab50.root t
      where t.active and t.channel='CLABONLY'
        and (t.thread,t.actor,t.source,t.revision,t.quote)=
            (candidate.thread,candidate.actor,candidate.source,candidate.revision,candidate.quote)
      on conflict(event_id) do nothing;
    if found then added := added+1; end if;
  end loop;
  return added;
end;
$$;
revoke execute on function lab154.bind_questions() from public;
grant usage on schema lab154 to workflow;
grant execute on function lab154.bind_questions() to workflow;
