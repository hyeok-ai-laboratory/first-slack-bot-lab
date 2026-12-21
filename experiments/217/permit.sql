-- Fixture owner only. The owner verifies the inputs before issuing a new ID.
begin;
create schema lab217;
create table lab217.issued(id text primary key check (length(btrim(id)) between 1 and 128));
create table lab217.slot(
 singleton boolean primary key check(singleton),
 permit text references lab217.issued, since timestamptz, deadline timestamptz, boot timestamptz
);
insert into lab217.slot(singleton) values(true);

create function lab217.stop() returns void language plpgsql set search_path=pg_catalog as $$
begin
 update lab217.slot set permit=null, since=null, deadline=null, boot=null;
 update lab16.sync set state='blocked',ticket=ticket+1;
 delete from lab16.scan;
end;
$$;

create function lab217.arm(id text, until_at timestamptz) returns boolean
language plpgsql set search_path=pg_catalog as $$
declare t timestamptz;
begin
 -- A failed renewal cannot continue the old collection.
 perform lab217.stop();
 t:=clock_timestamp();
 if id is null or length(btrim(id)) not between 1 and 128 or until_at is null
   or not isfinite(until_at) or until_at<=t then return false; end if;
 insert into lab217.issued values(id) on conflict do nothing;
 if not found then return false; end if;
 update lab217.slot set permit=id, since=t, deadline=until_at, boot=pg_postmaster_start_time();
 return found;
end;
$$;

create function lab217.valid() returns boolean language sql volatile set search_path=pg_catalog as $$
 select exists(select 1 from lab217.slot
   where permit is not null and boot=pg_postmaster_start_time()
   and since<=clock_timestamp() and clock_timestamp()<deadline)
$$;
create function lab217.enter() returns boolean language plpgsql set search_path=pg_catalog as $$
begin
 if current_setting('transaction_isolation')<>'read committed' then return false; end if;
 perform 1 from lab217.slot for share;
 return found and lab217.valid();
end;
$$;
revoke all on all functions in schema lab217 from public;

create or replace view lab16.citable as
 select n.* from lab16.latest n cross join lab16.sync s
 where n.confirmed and s.state='ready' and lab217.valid();
revoke select on lab16.citable from collector;

alter function lab16.start_scan() rename to unguarded_start;
alter function lab16.receive(bigint,integer,jsonb) rename to unguarded_receive;
alter function lab50.answer(text,text,text,text) rename to unguarded_answer;
revoke all on function lab16.unguarded_start(),lab16.unguarded_receive(bigint,integer,jsonb) from collector, public;
revoke all on function lab50.unguarded_answer(text,text,text,text) from workflow, public;

create function lab16.start_scan() returns bigint language plpgsql security definer set search_path=pg_catalog as $$
begin
 if not lab217.enter() then raise exception 'collection paused'; end if;
 return lab16.unguarded_start();
end;
$$;
create function lab16.receive(expected bigint,ordinal integer,envelope jsonb)
returns table(ticket text,outcome text,cursor text)
language plpgsql security definer set search_path=pg_catalog as $$
begin
 if lab217.enter() then
   select * into ticket,outcome,cursor from lab16.unguarded_receive(expected,ordinal,envelope);
   if lab217.valid() then return next; return; end if;
 end if;
 return query select expected::text,'paused'::text,null::text;
end;
$$;
create function lab50.answer(event_key text,destination text,root_key text,requester text)
returns table(status text,source text,revision integer,quote text)
language plpgsql security definer set search_path=pg_catalog as $$
begin
 if lab217.enter() then
   select * into status,source,revision,quote from lab50.unguarded_answer(event_key,destination,root_key,requester);
   if lab217.valid() then return next; return; end if;
 end if;
 return query select 'unknown'::text,null::text,null::integer,null::text;
end;
$$;
revoke all on function lab16.start_scan(),lab16.receive(bigint,integer,jsonb),lab50.answer(text,text,text,text) from public;
grant execute on function lab16.start_scan(),lab16.receive(bigint,integer,jsonb) to collector;
grant execute on function lab50.answer(text,text,text,text) to workflow;
select lab217.stop();
commit;
