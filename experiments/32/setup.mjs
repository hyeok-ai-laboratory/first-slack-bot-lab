import { readFileSync } from 'node:fs';
import { integrated, refresh } from '../18/setup.mjs';
export async function controlled(run) {
  await integrated(async (lab) => {
    await lab.pool.query(readFileSync(new URL('./control.sql', import.meta.url), 'utf8'));
    await refresh(lab.pool);
    await run(lab);
  });
}
