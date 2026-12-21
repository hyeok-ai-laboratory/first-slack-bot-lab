import { readFileSync } from 'node:fs';
import { withSearch, rank } from '../48/search.mjs';
import { index, pages } from '../48/sample.mjs';
import { refresh } from '../18/setup.mjs';

export const requests = Array.from({ length: 6 }, (_, i) => ({
  event: 'EvLab' + i,
  channel: 'CLABONLY',
  thread: 'Thread' + i,
  actor: 'User' + i,
}));

export function isolated(run) {
  return withSearch(async (lab) => {
    const { pool } = lab;
    await pool.query(readFileSync(new URL('./thread.sql', import.meta.url), 'utf8'));
    await refresh(pool, pages);
    for (const [i, request] of requests.entries()) {
      const n = pages[i % 2];
      await pool.query(
        'insert into lab50.root(channel,thread,actor,source,revision,quote) values($1,$2,$3,$4,$5,$6)',
        [request.channel, request.thread, request.actor, n.id, n.revision, n.decision],
      );
    }
    await run(lab);
  });
}

export function keys({ event, channel, thread, actor }) {
  return [event, channel, thread, actor];
}

export async function ask({ pool, engine }, request, query, load = () => index) {
  const {
    rows: [bound],
  } = await pool.query(
    `
   insert into lab50.question(event_id,channel,thread,actor,ticket,source,revision,quote)
   select $1,r.channel,r.thread,r.actor,s.ticket,r.source,r.revision,r.quote
     from lab50.root r cross join lab16.sync s
    where r.channel=$2 and r.thread=$3 and r.actor=$4 and r.active and s.state='ready'
   on conflict do nothing returning event_id,ticket`,
    keys(request),
  );
  if (!bound) return false;
  return matchQuestion({ pool, engine }, bound, query, load);
}

export async function matchQuestion({ pool, engine }, bound, query, load = () => index) {
  const { rows: notes } = await pool.query(
    `
   select n.id,n.revision,n.decision from lab16.citable n cross join lab16.sync s
   where s.ticket=$1 order by n.id`,
    [bound.ticket],
  );
  if (!notes.length) return false;
  const match = await rank(engine, notes, await load(), query);
  if (!match) return false;
  const result = await pool.query(
    `update lab50.question q set matched=true from lab16.sync s
    where q.event_id=$1 and s.ticket=q.ticket and s.state='ready' and not q.matched and q.ticket=$5
      and q.source=$2 and q.revision=$3 and q.quote=$4`,
    [bound.event_id, match.id, match.revision, match.decision, bound.ticket],
  );
  return result.rowCount === 1;
}
