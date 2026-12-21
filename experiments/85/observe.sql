-- Disposable database only. public.note_sync is the receiver's last-result table.
create schema lab85;
create table lab85.receipt (
  seq bigint generated always as identity primary key,
  scope text not null, observed timestamptz not null, ok boolean not null,
  broken_after boolean not null default false
);
create index receipt_by_scope on lab85.receipt(scope,seq desc);
create function lab85.capture() returns trigger language plpgsql set search_path=pg_catalog as $$
begin
  if tg_op='DELETE' then
    delete from lab85.receipt where scope=old.scope;
    return old;
  end if;
  if tg_op='UPDATE' and (new.scope<>old.scope or new.scheduled_at is null) then
    delete from lab85.receipt where scope=old.scope;
  end if;
  if new.scheduled_at is not null and
     (tg_op='INSERT' or new.scheduled_at is distinct from old.scheduled_at
       or new.scheduled_result is distinct from old.scheduled_result) then
    insert into lab85.receipt(scope,observed,ok)
    values(new.scope,new.scheduled_at,new.scheduled_result is not distinct from 'ready');
  end if;
  -- A failed manual read is a break, never an extra scheduled sample.
  -- Keep the actual result of the last scheduled read for diagnosis.
  if new.outcome is null or new.outcome not in ('reading','ready') then
    update lab85.receipt set broken_after=true
      where seq=(select seq from lab85.receipt where scope=new.scope order by seq desc limit 1)
        and not broken_after;
  end if;
  return new;
end;
$$;
create trigger scheduled_receipt after insert or update or delete on public.note_sync
  for each row execute function lab85.capture();

-- Intersect actual continuous intervals, not just two independent pass flags.
create function lab85.report(target text, at_time timestamptz, boot_time timestamptz)
returns table(receiver text, samples bigint, overlap_seconds bigint, passed boolean)
language sql stable set search_path=pg_catalog as $$
with ordered as (
  select *, lag(observed) over(order by seq) as prior
  from lab85.receipt where scope=target
), boundaries as (
  select *,max(case when not ok or broken_after then seq+1
    when prior is null or observed-prior>interval '90 seconds'
      or date_trunc('minute',observed at time zone 'UTC') <>
         date_trunc('minute',prior at time zone 'UTC') + interval '1 minute'
      then seq end) over() as start_seq
  from ordered
), notes as (
  select count(*) n,min(observed) first_at,max(observed) last_at
  from boundaries where seq>=start_seq
), service as (
  select min(observed) first_at,max(observed) last_at
  from lab60.timeline where seq>=(select max(reset_at) from lab60.timeline)
), duration as (
  select r.service_state,n.n,n.last_at,
    case when n.n=0 or s.first_at is null then 0 else
    greatest(0,floor(extract(epoch from least(n.last_at,s.last_at)-greatest(n.first_at,s.first_at))))::bigint end as elapsed
  from notes n cross join service s cross join lab60.report(at_time,boot_time) r
)
select service_state,n,elapsed,coalesce(service_state='sampled_24h' and n>=1441
  and exists(select 1 from public.note_sync
    where scope=target and scheduled_at=last_at and scheduled_result='ready' and outcome='ready')
  and elapsed>=86400 and last_at between at_time-interval '90 seconds' and at_time,false)
from duration;
$$;
revoke execute on function lab85.capture(),lab85.report(text,timestamptz,timestamptz) from public;
