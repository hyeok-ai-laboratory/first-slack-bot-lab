begin;
-- Keep the consumed allowance separately from #223's next-claim fields.
alter table lab34.job add column pending_id text references lab217.issued,
 add column pending_until timestamptz, add column pending_clock timestamptz,
 add column sent boolean not null default false;

create function lab34.capture() returns trigger language plpgsql set search_path=pg_catalog as $$
begin
 if old.state='waiting' and new.state='in_flight' then
   new.pending_id:=old.permission_id;
   new.pending_until:=old.allowance_stop;
   new.pending_clock:=old.free_until;
   new.sent:=false;
 else
   -- A new cost publication, including a stop, invalidates a pending attempt.
   new.pending_id:=null;
   new.pending_until:=null;
   new.pending_clock:=null;
 end if;
 return new;
end;
$$;
revoke all on function lab34.capture() from public;
create trigger capture before update of state,journal,free_until,allowance_stop,model_stop on lab34.job
 for each row execute function lab34.capture();

create function lab34.dispatch(expected integer) returns table(ticket integer)
language plpgsql security definer set search_path=pg_catalog as $$
declare live boolean;
begin
 live:=lab217.enter();
 perform 1 from lab34.job j where j.singleton and j.state='in_flight'
   and j.ticket=expected and not j.sent for update;
 if not found then return; end if;
 if live and lab217.valid() then
   return query update lab34.job j set sent=true
    from lab217.slot p, lab14.scenario s
    where j.singleton and s.singleton and j.pending_id=p.permit
      and j.ticket=expected and j.state='in_flight' and not j.sent
      and j.journal->>'plan' is not null
      and extract(epoch from clock_timestamp())*1000 >= (j.journal->>'last')::bigint
      and clock_timestamp()<j.pending_until and clock_timestamp()<j.model_stop
      and j.retry_at<=s.observed_at and s.observed_at<j.pending_clock
      and lab217.valid()
    returning j.ticket;
   if found then return; end if;
 end if;
 -- No I/O started. Require a fresh allowance and never recycle this ticket.
 update lab34.job j set state='waiting',free_until=null,allowance_stop=null
   where j.singleton and j.ticket=expected and j.state='in_flight' and not j.sent;
end;
$$;

alter function lab34.finish(integer,integer,integer) rename to previous_finish;
revoke all on function lab34.previous_finish(integer,integer,integer) from retry_worker,public;
create function lab34.finish(expected integer, code integer, seconds integer)
returns text language plpgsql security definer set search_path=pg_catalog as $$
begin
 perform 1 from lab34.job j where j.singleton and j.state='in_flight'
   and j.ticket=expected and j.sent for update;
 if not found then return null; end if;
 return lab34.previous_finish(expected,code,seconds);
end;
$$;
revoke all on function lab34.dispatch(integer),lab34.finish(integer,integer,integer) from public;
grant execute on function lab34.dispatch(integer),lab34.finish(integer,integer,integer) to retry_worker;
commit;
