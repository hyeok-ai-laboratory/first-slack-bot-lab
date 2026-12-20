create schema lab32;
create role operator32 login;
create table lab32.control (
  singleton boolean primary key check (singleton),
  revision bigint not null check (revision > 0),
  paused boolean not null
);
insert into lab32.control values(true,1,true);

-- Only the operator can change the state. A delayed request cannot undo a later pause.
create function lab32.change(expected bigint, stop_writes boolean)
returns bigint language sql security definer set search_path=pg_catalog as $$
  update lab32.control set revision=revision+1, paused=stop_writes
  where singleton and revision=expected returning revision;
$$;

-- Keep the row locked until the existing approval transaction has finished.
create function lab32.approve(proposal_key text, actor text, target text)
returns text language plpgsql security definer set search_path=pg_catalog as $$
declare stopped boolean;
begin
  select paused into stopped from lab32.control where singleton for share;
  if stopped is distinct from false then return 'paused'; end if;
  return lab18.approve(proposal_key,actor,target);
end;
$$;

revoke execute on function lab18.approve(text,text,text) from workflow;
revoke execute on function lab32.change(bigint,boolean),lab32.approve(text,text,text) from public;
grant usage on schema lab32 to workflow,operator32;
grant select (revision,paused) on lab32.control to operator32;
grant execute on function lab32.change(bigint,boolean) to operator32;
grant execute on function lab32.approve(text,text,text) to workflow;
