import { readFileSync } from 'node:fs';
import { cluster } from '../8/cluster.mjs';
export const allow =
  "update lab34.job set free_until=observed_at+interval '10 minutes' from lab14.scenario";
export const advance = "update lab14.scenario set observed_at=observed_at+interval '1 minute'";
export const claim = 'select ticket from lab34.claim()';
export async function queued(run) {
  await cluster(
    async (lab) => {
      await lab.pool.query(readFileSync(new URL('./queue.sql', import.meta.url), 'utf8'));
      await run(lab);
    },
    new URL('../14/rules.sql', import.meta.url),
  );
}
