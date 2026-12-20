-- Only for the disposable database created by this experiment.
create schema lab8;

create table lab8.note (
  id text primary key,
  revision integer not null,
  confirmed boolean not null,
  decision text not null
);
create table lab8.task (
  id text primary key,
  revision integer not null,
  status text not null
);
create table lab8.proposal (
  id text primary key,
  reviewer text not null,
  note_id text not null references lab8.note,
  note_revision integer not null,
  task_id text not null references lab8.task,
  task_revision integer not null,
  before_status text not null,
  after_status text not null check (after_status <> before_status),
  state text not null default 'pending' check (state in
    ('pending', 'applied', 'rejected', 'held', 'revision_requested', 'stale'))
);

-- One immutable proposal per review. Editing or resuming needs a fresh proposal ID.
create function lab8.decide(proposal_key text, actor text, target text, action text)
returns text language plpgsql security definer set search_path = pg_catalog as $$
declare
  p lab8.proposal%rowtype;
begin
  select * into p from lab8.proposal where id = proposal_key for update;
  if not found or actor is distinct from p.reviewer or target is distinct from p.task_id then
    return 'denied';
  end if;
  if p.state <> 'pending' then
    return 'already_' || p.state;
  end if;

  case action
    when 'reject' then p.state := 'rejected';
    when 'hold' then p.state := 'held';
    when 'edit' then p.state := 'revision_requested';
    when 'approve' then
      -- Keep the checked evidence stable through the task update and receipt.
      perform 1 from lab8.note
        where id = p.note_id and confirmed and revision = p.note_revision
          and decision = p.task_id || ' → ' || p.after_status
        for share;
      if not found then
        p.state := 'stale';
      else
        update lab8.task set status = p.after_status, revision = revision + 1
          where id = p.task_id and revision = p.task_revision and status = p.before_status;
        p.state := case when found then 'applied' else 'stale' end;
      end if;
    else return 'denied';
  end case;

  update lab8.proposal set state = p.state where id = p.id;
  return p.state;
end;
$$;

-- Return both the recorded outcome and the current task. Never retry a write on drift.
create view lab8.receipt as
select p.id, p.state, t.status, t.revision,
  (p.state = 'applied' and t.revision = p.task_revision + 1 and t.status = p.after_status) as verified
from lab8.proposal p join lab8.task t on p.task_id = t.id;

revoke execute on function lab8.decide(text,text,text,text) from public;
create role workflow login;
grant usage on schema lab8 to workflow;
grant execute on function lab8.decide(text,text,text,text) to workflow;
grant select on lab8.receipt to workflow;
