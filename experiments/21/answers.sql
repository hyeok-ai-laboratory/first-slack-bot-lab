-- #16 stores one decision per page, always on line 1. #12 names page A "note-A".
revoke select on lab12.answers from workflow;
create schema lab21;
create view lab21.answers with (security_barrier=true) as
select a.event_id, a.channel, a.thread_ts,
       case when n.id is null then 'unknown' else 'verified' end as status,
       case when n.id is not null then a.citation end as citation
from lab12.answers a
left join lab16.citable n
  on a.status='verified'
 and a.citation->>'source' = 'note-' || n.id
 and a.citation->>'revision' = n.revision::text
 and a.citation->>'line' = '1'
 and a.citation->>'quote' = n.decision;
grant usage on schema lab21 to workflow;
grant select on lab21.answers to workflow;
