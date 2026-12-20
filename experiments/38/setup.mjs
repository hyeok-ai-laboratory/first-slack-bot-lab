import { readFileSync } from 'node:fs';
import { seed } from '../8/cluster.mjs';
import { controlled } from '../32/setup.mjs';
import { refresh, documents } from '../18/setup.mjs';

export const initial = [
  documents[0],
  { id: 'B', revision: 3, confirmed: true, decision: 'B → 진행' },
];
export const revised = [{ ...initial[0], revision: 2, decision: 'A → 완료' }, initial[1]];

export async function review(run) {
  await controlled(async (lab) => {
    const { pool } = lab;
    await seed(pool, 'B');
    await pool.query("update lab8.note set revision=3 where id='B'");
    await pool.query("update lab8.proposal set note_revision=3 where id='B'");
    await refresh(pool, initial);
    await pool.query(readFileSync(new URL('./review.sql', import.meta.url), 'utf8'));
    await run(lab);
  });
}
export async function correct(pool) {
  await pool.query("update lab8.note set revision=2, decision='A → 완료' where id='A'");
  return refresh(pool, revised);
}
