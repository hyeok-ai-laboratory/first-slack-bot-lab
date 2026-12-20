import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite/vector';
import { cluster } from '../8/cluster.mjs';

export async function withSearch(run) {
  const engine = new PGlite({ extensions: { vector } });
  try {
    await engine.exec('create extension vector');
    await cluster(
      async (lab) => {
        await lab.pool.query(readFileSync(new URL('./answer.sql', import.meta.url), 'utf8'));
        await run({ ...lab, engine });
      },
      new URL('../16/history.sql', import.meta.url),
    );
  } finally {
    await engine.close();
  }
}

function valid(v) {
  return (
    Array.isArray(v) &&
    v.length === 2 &&
    v.every((x) => Number.isFinite(x) && Math.abs(x) <= 1) &&
    Math.hypot(...v) > 0.001
  );
}

export async function rank(engine, notes, index, query) {
  if (!valid(query) || !notes.length) return null;
  const embeddings = [];
  for (const note of notes) {
    const matches = index.filter(
      (row) =>
        row.scope === 'lab' &&
        row.id === note.id &&
        row.revision === note.revision &&
        row.decision === note.decision,
    );
    if (matches.length !== 1 || !valid(matches[0].embedding)) return null;
    embeddings.push(matches[0].embedding);
  }
  const {
    rows: [best, second],
  } = await engine.query(
    `
  select ordinality::int as position, value::vector(2) <=> $2::vector(2) as distance
  from jsonb_array_elements_text($1::jsonb) with ordinality
  order by distance limit 2`,
    [JSON.stringify(embeddings), JSON.stringify(query)],
  );
  if (!(best.distance <= 0.15) || (second && !(second.distance - best.distance >= 0.05)))
    return null;
  return notes[best.position - 1];
}

export async function search({ pool, engine }, loadIndex, query) {
  // Clear previous output before doing work that may time out.
  const {
    rows: [{ attempt, ticket }],
  } = await pool.query(`
   update lab48.search q set attempt=q.attempt+1,ticket=s.ticket,
     source=null,revision=null,decision=null from lab16.sync s returning q.attempt,q.ticket`);
  const { rows: notes } = await pool.query(
    `
   select n.id,n.revision,n.decision from lab16.citable n cross join lab16.sync s
   where s.ticket=$1 order by n.id`,
    [ticket],
  );
  if (!notes.length) return;
  const best = await rank(engine, notes, await loadIndex(), query);
  if (!best) return;
  await pool.query(
    `update lab48.search set source=$3,revision=$4,decision=$5
    where attempt=$1 and ticket=$2 and exists (select 1 from lab16.sync where ticket=$2 and state='ready')`,
    [attempt, ticket, best.id, best.revision, best.decision],
  );
}
