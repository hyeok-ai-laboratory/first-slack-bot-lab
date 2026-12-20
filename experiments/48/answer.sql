-- One isolated synthetic query. Only the search driver can publish a candidate.
alter role workflow rename to collector;
create role workflow login;
create schema lab48;
create table lab48.search (
  singleton boolean primary key check(singleton),
  attempt bigint not null default 0,
  ticket bigint,
  source text,
  revision integer,
  decision text
);
insert into lab48.search(singleton) values(true);

-- Never return a quotation from the vector store. Read the current source again.
create view lab48.answer as
select case when n.id is null then 'unknown' else 'verified' end as status,
       n.id as source, n.revision, n.decision as quote
from lab48.search q cross join lab16.sync s
left join lab16.citable n on s.ticket=q.ticket and s.state='ready'
  and n.id=q.source and n.revision=q.revision and n.decision=q.decision;
grant usage on schema lab48 to workflow;
grant select on lab48.answer to workflow;
