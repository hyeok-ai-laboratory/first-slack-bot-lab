-- One synthetic job. Only the scenario owner can confirm a fresh free allowance.
create schema lab34;
create table lab34.job (
  singleton boolean primary key check(singleton),
  state text not null check(state in ('waiting','in_flight','done','review')),
  ticket integer not null default 0,
  retry_at timestamptz not null,
  free_until timestamptz
);
insert into lab34.job(singleton,state,retry_at) values(true,'waiting','-infinity');

-- Consuming the allowance and starting the attempt are one operation.
create function lab34.claim() returns table (ticket integer)
language sql security definer set search_path=pg_catalog as $$
  update lab34.job j set state='in_flight',ticket=j.ticket+1,free_until=null
  from lab14.scenario s
  where j.singleton and s.singleton and j.state='waiting'
    and j.retry_at<=s.observed_at and s.observed_at<j.free_until
  returning j.ticket;
$$;

create function lab34.finish(expected integer, code integer, seconds integer)
returns text language sql security definer set search_path=pg_catalog as $$
  update lab34.job j set
    state=case when code=200 then 'done'
               when code=429 and seconds between 1 and 86400 then 'waiting'
               else 'review' end,
    retry_at=case when code=429 and seconds between 1 and 86400
                  then s.observed_at + make_interval(secs=>seconds)
                  else 'infinity' end,
    free_until=null
  from lab14.scenario s
  where j.singleton and s.singleton and j.state='in_flight' and j.ticket=expected
  returning j.state;
$$;
revoke execute on function lab34.claim(),lab34.finish(integer,integer,integer) from public;
grant usage on schema lab34 to workflow;
grant execute on function lab34.claim(),lab34.finish(integer,integer,integer) to workflow;
