-- Disposable cluster. Keep grants on the original claim function.
alter table lab34.job
  add column journal jsonb not null default '{"last":0,"blocked":0,"plan":null}',
  add column model_stop timestamptz,
  add column allowance_stop timestamptz;
update lab34.job set free_until=null;

create or replace function lab34.claim() returns table(ticket integer)
language plpgsql security definer set search_path=pg_catalog as $$
declare
  moment timestamptz;
begin
  perform 1 from lab34.job where singleton for update;
  moment := clock_timestamp();
  return query update lab34.job j set state='in_flight',ticket=j.ticket+1,
      free_until=null, allowance_stop=null
    from lab14.scenario s
    where j.singleton and s.singleton and j.state='waiting'
      and j.retry_at<=s.observed_at and s.observed_at<j.free_until
      and j.journal->>'plan' is not null
      and extract(epoch from moment)*1000 >= (j.journal->>'last')::bigint
      and moment<j.model_stop and moment<j.allowance_stop
    returning j.ticket;
end;
$$;
