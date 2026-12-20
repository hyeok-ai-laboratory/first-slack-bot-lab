-- One synthetic workspace. A trusted owner supplies the authenticated roots.
revoke select on lab48.answer from workflow;
create schema lab50;
create table lab50.root (
  thread text primary key,
  channel text not null check(channel='CLABONLY'),
  actor text not null,
  source text not null,
  revision integer not null,
  quote text not null,
  active boolean not null default true
);
create table lab50.question (
  event_id text primary key,
  channel text not null,
  thread text references lab50.root not null,
  actor text not null,
  ticket bigint not null,
  source text not null,
  revision integer not null,
  quote text not null,
  matched boolean not null default false
);

create function lab50.answer(event_key text, destination text, root_key text, requester text)
returns table(status text, source text, revision integer, quote text)
language sql security definer set search_path=pg_catalog as $$
  with verified as (
    select n.id,n.revision,n.decision
      from lab50.question q
      join lab50.root r using(channel,thread,actor,source,revision,quote)
      join lab16.sync s on s.ticket=q.ticket and s.state='ready'
      join lab16.citable n on n.id=q.source and n.revision=q.revision and n.decision=q.quote
     where q.event_id=event_key and q.channel=destination and q.thread=root_key
       and q.actor=requester and q.matched and r.active
  )
  select case when v.id is null then 'unknown' else 'verified' end,
         v.id,v.revision,v.decision
  from (values(true)) as request(singleton) left join verified v on true;
$$;
revoke execute on function lab50.answer(text,text,text,text) from public;
grant usage on schema lab50 to workflow;
grant execute on function lab50.answer(text,text,text,text) to workflow;
