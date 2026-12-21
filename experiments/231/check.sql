-- A single snapshot for the exact rollback scope, never a permission to deploy.
with jobs as (
 select * from public.reservations where scope=$1
), events as (
 select * from public.inbox where scope=$1
), waiting as (
 select * from events where sent is null and sending is null
   and suppressed_at is null and not legacy_hold
), notices as (
 select e.command, r.id, r.rev, r.queued, r.audience
 from waiting e left join jobs r on r.actor=e.actor and r.id=(e.command->>'id')::integer
 where e.intent='notify'
)
select
 exists(select 1 from jobs union all select 1 from events) as present,
 (select count(*)::int from jobs where active and audience='personal') as active,
 (select count(*)::int from waiting where intent='schedule' and reply is null
  and command->>'action' in ('create','move') and command->>'audience'='personal') as pending,
 (select count(*)::int from notices where queued and rev=(command->>'rev')::integer
    and command->>'audience'='personal') as queued,
 (select count(*)::int from events where intent='notify' and sent is null and sending is not null) as uncertain,
 (select count(*)::int from notices where id is null or command->>'rev' is null
    or (queued and rev=(command->>'rev')::integer and audience is distinct from (command->>'audience')))
 + (select count(*)::int from waiting where intent='schedule' and reply is null
    and (command->>'action' is null or command->>'action' not in ('create','move','list','help','cancel')
      or (command->>'action'='create' and command->>'audience' is null)
      or command->>'audience' not in ('personal','channel'))) as review;
