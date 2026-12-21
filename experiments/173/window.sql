-- Install only in the disposable single-receiver database.
alter table bot_sample add column cost_plan text
 check(cost_plan ~ '^[0-9a-f]{64}$');

create function record_cost_sample(digest text) returns boolean language plpgsql as $$
begin
  -- record_bot_sample locks the sample table until transaction end.
  if not record_bot_sample() then return false; end if;
  update bot_sample set cost_plan=digest
    where seq=(select max(seq) from bot_sample);
  return true;
end;
$$;
revoke execute on function record_cost_sample(text) from public;

-- Compare the service and scheduled collection with the uninterrupted
-- suffix for the current plan. A missing digest never matches another NULL.
create function cost_observation(current_plan text)
 returns table(scope text, service_samples bigint, cost_samples bigint,
               common_seconds bigint, sampled_24h boolean)
 language sql stable as $$
 with steps as (
   select seq,observed,cost_plan,lag(observed) over w as prev,
          lag(cost_plan) over w as prior_plan,
          lag(boot) over w as prior_boot, boot
   from bot_sample window w as (order by seq)
 ), bounds as (
   select max(case
     when cost_plan is null or cost_plan is distinct from current_plan then seq+1
     when prior_plan is distinct from cost_plan or boot is distinct from prior_boot
       or observed-prev>interval '90 seconds'
       or date_trunc('minute',observed at time zone 'UTC') <>
          date_trunc('minute',prev at time zone 'UTC')+interval '1 minute'
       then seq end) as first_seq from steps
 ), period as (
   select min(observed) as since,count(*) as samples
   from steps where seq >= (select first_seq from bounds)
 ), span as (
   select j.scope,j.run_samples,p.samples,j.sampled_24h,
     case when not coalesce(j.timely,false) or j.outcome is distinct from 'ready'
       or j.receiver not in ('collecting','sampled_24h') or p.since is null
       or b.latest is null or j.scheduled_at is null then 0
       else greatest(0,least(j.overlap_seconds,
         floor(extract(epoch from least(j.scheduled_at,b.latest)-p.since))::bigint))
     end as seconds
   from joint_observation j cross join bot_window b cross join period p
 )
 select s.scope,s.run_samples::bigint,s.samples,s.seconds,
   coalesce(s.sampled_24h and s.samples>=1441 and s.seconds>=86400,false)
 from span s
$$;
revoke execute on function cost_observation(text) from public;
