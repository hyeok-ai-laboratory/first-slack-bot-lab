-- A single isolated pair of synthetic pages. The driver controls the source.
create schema lab16;
-- Fixture owner only. Page content cannot assign a different task.
create table lab16.target (
  source text primary key check (source in ('A','B')),
  task text not null check (task in ('A','B'))
);
insert into lab16.target values ('A','A'),('B','B');
create table lab16.source (id text primary key, revision integer, confirmed boolean, decision text);
create table lab16.history (
  id text check (id in ('A','B')),
  revision integer check (revision > 0),
  confirmed boolean not null,
  decision text not null,
  primary key (id, revision)
);
-- Keep the highest observed revision even if the other page was missing.
-- This guard is never queried as evidence.
create table lab16.observed (
  id text primary key check (id in ('A','B')),
  revision integer not null,
  confirmed boolean,
  decision text,
  disputed boolean not null default false,
  check (disputed or (confirmed is not null and decision is not null))
);
create table lab16.sync (
  singleton boolean primary key check (singleton),
  ticket bigint not null,
  origin text not null check (origin in ('manual','scheduled')),
  state text not null check (state in ('reading','blocked','ready'))
);
insert into lab16.sync values (true,0,'manual','blocked');

-- Filter confirmation after choosing the newest revision, never before.
create view lab16.latest as
  select distinct on (id) * from lab16.history order by id, revision desc;
create view lab16.citable as
  select n.* from lab16.latest n cross join lab16.sync s
  where n.confirmed and s.state='ready';

create function lab16.begin_read(trigger_kind text) returns bigint
language sql security definer set search_path=pg_catalog as $$
  update lab16.sync set ticket=ticket+1, origin=trigger_kind, state='reading'
  returning ticket;
$$;

create function lab16.finish_read(expected bigint, pages jsonb) returns text
language plpgsql security definer set search_path=pg_catalog as $$
declare
  page jsonb;
  prior lab16.observed%rowtype;
  problem text;
  seen text[] := '{}';
  rev integer;
  task_id text;
begin
  -- Take the same lock as begin_read and consume the ticket once.
  update lab16.sync set state='blocked' where ticket=expected and state='reading';
  if not found then return 'superseded'; end if;
  if jsonb_typeof(pages) is distinct from 'array' then return 'invalid'; end if;
  if jsonb_array_length(pages) <> 2 then problem := 'incomplete'; end if;
  for page in select value from jsonb_array_elements(pages) loop
    if (jsonb_typeof(page->'id')='string' and page->>'id' in ('A','B')
      and jsonb_typeof(page->'revision')='number' and page->>'revision' ~ '^[1-9][0-9]{0,8}$'
    ) is not true then
      problem := 'invalid';
      continue;
    end if;
    rev := (page->>'revision')::integer;
    select task into task_id from lab16.target where source=page->>'id';
    if not found then
      problem := 'invalid';
      continue;
    end if;
    -- A missing decision can accompany a withdrawal. Keep the version
    -- without publishing the malformed content or trusting a same-version retry.
    if (jsonb_typeof(page->'confirmed')='boolean'
      and jsonb_typeof(page->'decision')='string'
      and page->>'decision' in (task_id||' → 진행',task_id||' → 완료')
    ) is not true then
      problem := 'invalid';
      insert into lab16.observed (id,revision,disputed) values (page->>'id',rev,true)
      on conflict (id) do update set revision=excluded.revision,
        confirmed=null, decision=null, disputed=true
        where lab16.observed.revision<=excluded.revision;
      continue;
    end if;
    if page->>'id'=any(seen) then problem := 'invalid'; end if;
    seen := array_append(seen,page->>'id');
    select * into prior from lab16.observed where id=page->>'id';
    if not found or rev > prior.revision then
      insert into lab16.observed (id,revision,confirmed,decision)
        values (page->>'id',rev,(page->>'confirmed')::boolean,page->>'decision')
      on conflict (id) do update set revision=excluded.revision,
        confirmed=excluded.confirmed, decision=excluded.decision, disputed=false;
    elsif rev < prior.revision then
      problem := coalesce(problem,'stale');
    elsif prior.disputed or prior.confirmed <> (page->>'confirmed')::boolean
          or prior.decision <> page->>'decision' then
      update lab16.observed set disputed=true where id=prior.id;
      problem := coalesce(problem,'conflict');
    end if;
  end loop;
  if problem is not null then return problem; end if;
  -- At this point both observed rows match this complete batch. Preserve
  -- their version guards even if the confirmed assignments disagree.
  if exists (
    select t.task from lab16.observed o join lab16.target t on t.source=o.id
    where o.confirmed group by t.task having count(distinct o.decision)>1
  ) then
    return 'task_conflict';
  end if;
  -- Roll back a failed publish without losing observed withdrawals.
  begin
    insert into lab16.history
      select id,revision,confirmed,decision from jsonb_to_recordset(pages)
        as n(id text, revision integer, confirmed boolean, decision text)
      on conflict (id,revision) do nothing;
    update lab16.sync set state='ready';
  exception when others then
    return 'storage_failed';
  end;
  return 'ready';
end;
$$;

create role workflow login;
revoke all on function lab16.begin_read(text), lab16.finish_read(bigint,jsonb) from public;
grant usage on schema lab16 to workflow;
grant execute on function lab16.begin_read(text), lab16.finish_read(bigint,jsonb) to workflow;
grant select on lab16.source, lab16.citable to workflow;
