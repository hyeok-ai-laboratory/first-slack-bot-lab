-- The approval role may not invoke the original write path directly.
revoke execute on function lab8.decide(text,text,text,text) from workflow;
create schema lab18;
create function lab18.approve(proposal_key text, actor text, target text)
returns text language plpgsql security definer set search_path=pg_catalog as $$
declare
  p lab8.proposal%rowtype;
  phase text;
begin
  -- Hold the collection barrier through the task update. A concurrent refresh
  -- either finishes before this check or starts after the decision commits.
  select state into phase from lab16.sync where singleton for share;
  select * into p from lab8.proposal where id=proposal_key for update;
  if not found or actor is distinct from p.reviewer or target is distinct from p.task_id then
    return 'denied';
  end if;
  if p.state <> 'pending' then return 'already_' || p.state; end if;
  if phase is distinct from 'ready' then return 'awaiting_sync'; end if;
  if not exists (
    select 1 from lab16.citable
    where id=p.note_id and revision=p.note_revision
      and decision=p.task_id || ' → ' || p.after_status
  ) then
    update lab8.proposal set state='stale' where id=p.id;
    return 'stale';
  end if;
  return lab8.decide(p.id,actor,target,'approve');
end;
$$;
revoke execute on function lab18.approve(text,text,text) from public;
grant usage on schema lab18 to workflow;
grant execute on function lab18.approve(text,text,text) to workflow;
