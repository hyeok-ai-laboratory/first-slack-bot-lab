-- This role is the trusted, isolated HTTP adapter in the temporary database.
revoke execute on function lab16.advance(bigint,integer) from workflow;

create function lab16.receive(expected bigint, ordinal integer, envelope jsonb)
returns table(ticket text, outcome text, cursor text)
language plpgsql security definer set search_path=pg_catalog as $$
begin
 ticket:=expected::text;
 outcome:=lab16.accept_page(expected,ordinal,envelope->>'cursor',envelope->'response');
 if outcome='next' then
   select s.position into cursor from lab16.scan s where s.ticket=expected;
 end if;
 return next;
end;
$$;
revoke all on function lab16.receive(bigint,integer,jsonb) from public;
grant execute on function lab16.receive(bigint,integer,jsonb) to workflow;
