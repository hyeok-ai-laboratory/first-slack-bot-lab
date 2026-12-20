-- Only the test driver can configure the synthetic destination and receipts.
create schema lab56;
create table lab56.outbox (
  id integer generated always as identity primary key,
  kind text not null, subject text not null, occurrence timestamptz not null,
  unique(kind,subject,occurrence),
  foreign key(kind,subject,occurrence) references lab14.candidate,
  attempted boolean not null default false,
  receipt text unique,
  check(receipt is null or attempted)
);
create view lab56.ready as
  select o.id from lab56.outbox o cross join lab14.scenario s
  where not o.attempted and o.occurrence<=s.observed_at and (
    (o.kind='reminder' and exists(
      select from lab14.task t where t.id=o.subject and t.state='open'
        and t.remind_at=o.occurrence))
    or exists(
      select from lab14.incident i where i.id=o.subject and i.started_at=o.occurrence and (
        (o.kind='urgent' and (i.ended_at is null or i.ended_at>s.observed_at))
        or (o.kind='recovery' and i.ended_at<=s.observed_at and exists(
          select from lab56.outbox sent where sent.kind='urgent' and sent.subject=i.id
            and sent.occurrence=i.started_at and sent.receipt is not null))
      )
    )
  );

create function lab56.pending() returns table(id integer)
language plpgsql security definer set search_path=pg_catalog as $$
begin
  insert into lab56.outbox(kind,subject,occurrence)
    select kind,subject,occurrence from lab14.candidate order by kind,subject,occurrence
    on conflict do nothing;
  return query select r.id from lab56.ready r order by r.id;
end;
$$;
revoke execute on function lab56.pending() from public;
revoke execute on function lab34.claim(),lab34.finish(integer,integer,integer) from workflow;
grant usage on schema lab56 to workflow;
grant execute on function lab56.pending() to workflow;
