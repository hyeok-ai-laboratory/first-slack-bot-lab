-- Only for the temporary #219 database. Invalidate the previous generation.
begin;
select lab217.stop();
alter table lab217.slot add column last_seen timestamptz;
create function lab217.reset_signal() returns trigger language plpgsql set search_path=pg_catalog as $$
begin
 new.last_seen:=null;
 return new;
end;
$$;
revoke all on function lab217.reset_signal() from public;
create trigger reset_signal before update of permit on lab217.slot
 for each row execute function lab217.reset_signal();

-- This #219 supervisor call becomes a heartbeat. Never trust a time supplied
-- by the client, including when the row was locked during the call.
create or replace function lab217.active(expected text) returns boolean
language plpgsql security definer set search_path=pg_catalog as $$
declare t timestamptz;
begin
 if current_setting('transaction_isolation')<>'read committed' then return false; end if;
 perform 1 from lab217.slot where permit=expected for update;
 if not found then return false; end if;
 t:=clock_timestamp();
 update lab217.slot set last_seen=t
 where permit=expected and boot=pg_postmaster_start_time()
   and since<=t and t<deadline
   and coalesce(last_seen,since)<=t and t<coalesce(last_seen,since)+interval '3 seconds';
 return found;
end;
$$;

-- Keep the original function identity so the citable view uses this check too.
create or replace function lab217.valid() returns boolean language sql volatile set search_path=pg_catalog as $$
 select exists(select 1 from lab217.slot
  where permit is not null and boot=pg_postmaster_start_time()
    and since<=last_seen and last_seen<=clock_timestamp()
    and clock_timestamp()<least(deadline,last_seen+interval '3 seconds'))
$$;
commit;
