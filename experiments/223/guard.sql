begin;
alter table lab34.job add column permission_id text references lab217.issued;
-- Every publication or consumption clears the binding. Only the owner
-- checking a fresh allowance may bind the job to the active permit again.
create function lab34.clear_binding() returns trigger language plpgsql set search_path=pg_catalog as $$
begin
 new.permission_id:=null;
 return new;
end;
$$;
revoke all on function lab34.clear_binding() from public;
create trigger clear_binding before update of journal,free_until,allowance_stop on lab34.job
 for each row execute function lab34.clear_binding();

alter function lab34.claim() rename to prior_claim;
revoke all on function lab34.prior_claim() from retry_worker,public;
create function lab34.claim() returns table(ticket integer)
language plpgsql security definer set search_path=pg_catalog as $$
begin
 if not lab217.enter() then return; end if;
 perform 1 from lab34.job where singleton for update;
 if not lab217.valid() or not exists (
    select 1 from lab34.job j join lab217.slot s on s.permit=j.permission_id where j.singleton
 ) then return; end if;
 return query select c.ticket from lab34.prior_claim() c;
end;
$$;
revoke all on function lab34.claim() from public;
grant execute on function lab34.claim() to retry_worker;
commit;
