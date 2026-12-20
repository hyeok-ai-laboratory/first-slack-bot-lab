create schema lab38;
create table lab38.followup (
  original text primary key references lab8.proposal,
  ticket bigint not null,
  successor text unique references lab8.proposal
);
revoke execute on function lab32.approve(text,text,text) from workflow;

create function lab38.decide(proposal_key text, actor text, target text, action text)
returns text language plpgsql security definer set search_path=pg_catalog as $$
declare
  outcome text;
  current_ticket bigint;
begin
  if action='approve' then return lab32.approve(proposal_key,actor,target); end if;
  if (action in ('hold','reject','edit')) is not true then return 'denied'; end if;
  perform 1 from lab32.control where singleton and not paused for share;
  if not found then return 'paused'; end if;
  select ticket into strict current_ticket from lab16.sync where singleton for share;
  outcome := lab8.decide(proposal_key,actor,target,action);
  if outcome in ('held','revision_requested') then
    insert into lab38.followup(original,ticket) values(proposal_key,current_ticket);
  end if;
  return outcome;
end;
$$;

-- A fresh proposal is a preview, never an approval. Lock in the order used by decide.
create function lab38.reissue(proposal_key text, actor text, target text)
returns table (proposal text, before_status text, after_status text, evidence text)
language plpgsql security definer set search_path=pg_catalog as $$
declare
  attempt bigint;
  p lab8.proposal%rowtype;
  n lab8.note%rowtype;
  t lab8.task%rowtype;
begin
  perform 1 from lab32.control where singleton and not paused for share;
  if not found then return; end if;
  select ticket into attempt from lab16.sync where singleton and state='ready' for share;
  if not found then return; end if;
  select * into p from lab8.proposal where id=proposal_key for update;
  if not found or actor is distinct from p.reviewer or target is distinct from p.task_id
      or p.state not in ('held','revision_requested') then return; end if;
  perform 1 from lab38.followup where original=p.id and successor is null
    and ticket<attempt for update;
  if not found then return; end if;

  select * into n from lab8.note where id=p.note_id and confirmed for share;
  if not found or n.revision<p.note_revision or not exists (
    select 1 from lab16.citable where id=n.id and revision=n.revision and decision=n.decision
  ) then return; end if;
  after_status := case n.decision when target || ' → 진행' then '진행'
                                 when target || ' → 완료' then '완료' end;
  if after_status is null or (p.state='revision_requested' and
      (n.revision<=p.note_revision or after_status=p.after_status)) then return; end if;
  select * into t from lab8.task where id=p.task_id for share;
  if not found or t.status not in ('대기','진행','완료') or t.status=after_status then return; end if;

  proposal := gen_random_uuid()::text;
  before_status := t.status;
  evidence := n.decision;
  insert into lab8.proposal(id,reviewer,note_id,note_revision,task_id,task_revision,before_status,after_status)
    values(proposal,p.reviewer,n.id,n.revision,t.id,t.revision,before_status,after_status);
  update lab38.followup set successor=proposal where original=p.id;
  return next;
end;
$$;
revoke execute on function lab38.decide(text,text,text,text),lab38.reissue(text,text,text) from public;
grant usage on schema lab38 to workflow;
grant execute on function lab38.reissue(text,text,text) to workflow;

-- Exactly one selection from the test driver per manual n8n execution.
create table lab38.choice (
  singleton boolean primary key check (singleton),
  proposal text not null references lab8.proposal,
  target text not null,
  action text not null
);
create function lab38.consume() returns table (proposal text, outcome text)
language sql security definer set search_path=pg_catalog as $$
  with picked as (delete from lab38.choice returning *)
  select p.proposal,lab38.decide(p.proposal,'reviewer',p.target,p.action) from picked p;
$$;
revoke execute on function lab38.consume() from public;
grant execute on function lab38.consume() to workflow;
