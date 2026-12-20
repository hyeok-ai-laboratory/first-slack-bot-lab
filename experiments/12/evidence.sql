-- Load after #10, whose inbox accepts one synthetic team, channel and user only.
revoke all privileges on lab10.inbox from workflow;
revoke select(event_id) on lab10.inbox from workflow;
create schema lab12;
create table lab12.note (
  id text primary key check (id ~ '^[A-Za-z0-9-]+$'),
  revision integer not null check (revision > 0),
  confirmed boolean not null,
  lines text[] not null check (array_ndims(lines) = 1 and array_lower(lines,1) = 1)
);
create table lab12.proposal (
  root_event text primary key references lab10.inbox,
  task text not null check (task ~ '^[A-Za-z0-9-]+$'),
  target text not null check (target in ('대기','진행','완료')),
  source text not null,
  revision integer not null,
  line_no integer not null check (line_no > 0),
  quote text not null
);

-- One statement sees one snapshot. Only a unique root can supply context.
create view lab12.answers as
with roots as (
  select channel, thread_ts, min(event_id) as root_event
  from lab10.inbox where intent = 'preview'
  group by channel, thread_ts having count(*) = 1
), verified as (
  select p.root_event, jsonb_build_object(
    'source', n.id, 'revision', n.revision, 'line', p.line_no, 'quote', p.quote
  ) as citation
  from lab12.proposal p
  join lab12.note n on n.id = p.source and n.revision = p.revision
  where n.confirmed and n.lines[p.line_no] = p.quote
    and p.quote = p.task || ' → ' || p.target
    and not exists (
      select 1 from lab12.note other
      cross join lateral unnest(other.lines) as item(body)
      where other.confirmed and item.body <> p.quote
        and item.body in (p.task || ' → 대기', p.task || ' → 진행', p.task || ' → 완료')
    )
)
select q.event_id, q.channel, q.thread_ts,
       case when v.citation is null then 'unknown' else 'verified' end as status,
       v.citation
from lab10.inbox q
left join roots r using(channel, thread_ts)
left join verified v on v.root_event = r.root_event
where q.intent = 'why';
grant usage on schema lab12 to workflow;
grant select on lab12.answers to workflow;
