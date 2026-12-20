import { readFileSync } from 'node:fs';
import { withSample } from '../12/sample.mjs';
import { documents } from '../18/setup.mjs';

export const pages = [{ ...documents[0], revision: 2 }, documents[1]];
export const withdrawn = [{ ...pages[0], revision: 3, confirmed: false }, pages[1]];

export async function withAnswers(run) {
  await withSample(async (lab, citation) => {
    const sql = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
    // Both experiments originally create a role named workflow. Keep their privileges separate.
    await lab.pool.query('alter role workflow rename to reader');
    await lab.pool.query(sql('../16/history.sql'));
    await lab.pool.query(
      'alter role workflow rename to collector; alter role reader rename to workflow',
    );
    await lab.pool.query(sql('./answers.sql'));
    await run(lab, citation);
  });
}
