-- A short-lived account inside this experiment's temporary database.
create role monitor219 login;
grant usage on schema lab217 to monitor219;
create function lab217.active(expected text) returns boolean
language sql security definer set search_path=pg_catalog as $$
 select exists(select 1 from lab217.slot where permit=expected and lab217.valid())
$$;
create function lab217.retire(expected text) returns boolean
language plpgsql security definer set search_path=pg_catalog as $$
begin
 perform 1 from lab217.slot where permit=expected for update;
 if not found then return false; end if;
 perform lab217.stop();
 return true;
end;
$$;
revoke all on function lab217.active(text),lab217.retire(text) from public;
grant execute on function lab217.active(text),lab217.retire(text) to monitor219;
