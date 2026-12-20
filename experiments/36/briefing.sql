-- Disposable roles in this experiment's private cluster only.
alter role workflow rename to retry_worker;
create role workflow login;
create schema lab36;
create table lab36.latest (
  singleton boolean primary key check(singleton),
  ticket bigint not null default 0,
  started timestamptz,
  reading boolean not null default false,
  task text check(task in ('대기','진행','완료')),
  issue text check(issue in ('OPEN','CLOSED')),
  pr text check(pr in ('OPEN','CLOSED','MERGED')),
  project text check(project in ('대기','진행','완료')),
  check (num_nonnulls(issue,pr,project)=0 or
         (task is not null and num_nonnulls(issue,pr,project)=3))
);
insert into lab36.latest(singleton) values (true);

create view lab36.briefing as
select j.state as model,
       case when l.task is null then 'unknown'
            when l.issue is null then 'task_only'
            else 'linked' end as coverage,
       l.task,l.issue,l.pr,l.project
from lab14.scenario s cross join lab34.job j
left join lab36.latest l on not l.reading
  and l.started<=s.observed_at
  and s.observed_at<l.started+interval '5 minutes';
grant usage on schema lab36 to workflow;
grant select on lab36.briefing to workflow;
