-- Install only in a fresh copy of the #203 fixture.
revoke execute on function lab16.finish_read(bigint,jsonb), lab16.begin_read(text) from workflow;
revoke select on lab16.source from workflow;

create table lab16.scan (
 singleton boolean primary key check(singleton),
 ticket bigint not null,
 step integer not null default 1,
 position text not null default '',
 visited text[] not null default '{}',
 first_pass jsonb not null default '[]',
 collected jsonb not null default '[]',
 outcome text not null default 'next'
);

create function lab16.start_scan() returns bigint
language plpgsql security definer set search_path=pg_catalog as $$
declare n bigint;
begin
 n := lab16.begin_read('manual');
 delete from lab16.scan;
 insert into lab16.scan(singleton,ticket) values(true,n);
 return n;
end;
$$;

-- A page is its own transaction. Save the observed versions before checking
-- the cursor so even a bad continuation cannot undo a withdrawal.
create function lab16.accept_page(expected bigint, ordinal integer, requested text, body jsonb)
returns text language plpgsql security definer set search_path=pg_catalog as $$
declare
 s lab16.scan%rowtype;
 items jsonb := body->'results';
 following text := body->>'next_cursor';
 chunk jsonb;
 result text;
 count_items integer;
 last_page boolean;
begin
 perform 1 from lab16.sync where ticket=expected and state='reading' for update;
 if not found then return 'superseded'; end if;
 select * into s from lab16.scan where ticket=expected for update;
 if not found or ordinal is distinct from s.step or requested is distinct from s.position
   then return 'superseded'; end if;
 last_page := s.step in (6,12);
 update lab16.sync set state='blocked';
 result := 'invalid';

 if jsonb_typeof(items)='array' then
   -- These small chunks can never publish a 120-document batch. Preserve
   -- valid observations even when the number of documents is wrong.
   for chunk in select jsonb_agg(value order by n)
     from jsonb_array_elements(items) with ordinality as p(value,n)
     group by (n-1)/20 order by (n-1)/20
   loop
     update lab16.sync set state='reading';
     perform lab16.finish_read(expected,chunk);
   end loop;
   s.collected := s.collected || items;
   select count(distinct value->>'id') into count_items from jsonb_array_elements(s.collected);
   if jsonb_array_length(items)<>20 then result := 'incomplete';
   elsif count_items<>jsonb_array_length(s.collected) then result := 'duplicate';
   elsif (body->'has_more') is distinct from to_jsonb(not last_page) then result := 'incomplete';
   elsif last_page and (body->'next_cursor') is distinct from 'null'::jsonb then result := 'cursor';
   elsif not last_page and (jsonb_typeof(body->'next_cursor') is distinct from 'string'
       or length(btrim(following)) not between 1 and 128
       or following=s.position or following=any(s.visited)) then result := 'cursor';
   elsif s.step=12 and s.first_pass<>s.collected then result := 'changed';
   elsif s.step=12 then
     update lab16.sync set state='reading';
     result := lab16.finish_read(expected,s.collected);
   else
     update lab16.sync set state='reading';
     update lab16.scan set step=step+1,
       position=case when last_page then '' else following end,
       visited=case when last_page then '{}'::text[] else array_append(s.visited,s.position) end,
       first_pass=case when last_page then s.collected else s.first_pass end,
       collected=case when last_page then '[]'::jsonb else s.collected end;
     return 'next';
   end if;
 end if;
 update lab16.scan set outcome=result,first_pass='[]',collected='[]',position='',visited='{}';
 return result;
end;
$$;

-- The fixture owner supplies two cursor chains. No page data in the CLI output.
create table lab16.responses (
 pass integer not null, position text not null, body jsonb not null, primary key(pass,position)
);
create function lab16.advance(expected bigint, ordinal integer)
returns text language plpgsql security definer set search_path=pg_catalog as $$
declare s lab16.scan%rowtype; response jsonb;
begin
 select * into s from lab16.scan where ticket=expected;
 if not found then return 'superseded'; end if;
 if s.outcome<>'next' then return s.outcome; end if;
 select body into response from lab16.responses
   where pass=case when ordinal<=6 then 1 else 2 end and position=s.position;
 return lab16.accept_page(expected,ordinal,s.position,response);
end;
$$;
revoke all on function lab16.start_scan(), lab16.accept_page(bigint,integer,text,jsonb),
  lab16.advance(bigint,integer) from public;
grant execute on function lab16.start_scan(), lab16.advance(bigint,integer) to workflow;
