import { readFileSync } from 'node:fs';
import { cluster, seed } from '../8/cluster.mjs';

export const documents = [
  { id: 'A', revision: 1, confirmed: true, decision: 'A → 진행' },
  { id: 'B', revision: 2, confirmed: false, decision: 'B → 완료' },
];

export async function refresh(pool, docs = documents) {
  const {
    rows: [{ ticket }],
  } = await pool.query("select lab16.begin_read('scheduled') as ticket");
  const {
    rows: [{ state }],
  } = await pool.query('select lab16.finish_read($1,$2) as state', [ticket, JSON.stringify(docs)]);
  return state;
}

export async function integrated(run) {
  await cluster(
    async (lab) => {
      const { pool } = lab;
      await pool.query('alter role workflow rename to collector');
      for (const path of ['../8/approval.sql', './approve.sql']) {
        await pool.query(readFileSync(new URL(path, import.meta.url), 'utf8'));
      }
      await seed(pool, 'A');
      await run(lab);
    },
    new URL('../16/history.sql', import.meta.url),
  );
}
