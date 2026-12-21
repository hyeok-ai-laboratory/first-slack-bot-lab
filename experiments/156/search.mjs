import { PGlite } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite/vector';
import { matchQuestion } from '../50/search.mjs';

export async function lookup(pool, id, env = process.env) {
  if (env.LAB_MOCK !== '1' || env.LAB_CHANNEL_ONLY !== '1' || pool.options.host !== '127.0.0.1')
    throw Error('Local channel fixture required');
  const incoming = await pool.query(
    "select 1 from inbox where id=$1 and intent='why' and reply_snapshot ? 'lookup'",
    [id],
  );
  if (!incoming.rowCount) return true;
  await pool.query('select lab154.bind_questions()');
  const {
    rows: [q],
  } = await pool.query(
    `
    select q.event_id,q.ticket from lab50.question q
    join lab54.lookup_requests v on v.id=q.event_id
    join lab16.sync s on s.ticket=q.ticket and s.state='ready'
    where q.event_id=$1 and not q.matched`,
    [id],
  );
  if (q) {
    const engine = new PGlite({ extensions: { vector } });
    try {
      await engine.exec('create extension vector');
      await matchQuestion({ pool, engine }, q, [1, 0]);
    } finally {
      await engine.close();
    }
  }
  const ready = await pool.query('select 1 from lab54.pending() where id=$1', [id]);
  // The fixture waits for this decision, including a rejected citation.
  await pool.query('insert into lab156_decision values($1,$2)', [id, ready.rowCount === 1]);
  return ready.rowCount === 1;
}
