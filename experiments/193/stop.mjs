import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { publish } from '../191/plan.mjs';
import { claim } from '../34/setup.mjs';

export async function both(pause, revoke) {
  const results = await Promise.allSettled(
    [pause, revoke].map((action) => Promise.resolve().then(action)),
  );
  return results.every((r) => r.status === 'fulfilled' && r.value === true);
}

export async function setup(pool, baseline) {
  const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
  // Keep the receiver's existing workflow privilege set unchanged.
  await pool.query(read('../14/rules.sql').replaceAll('workflow', 'quota193'));
  await pool.query(read('../34/queue.sql').replaceAll('workflow', 'quota193'));
  await pool.query(read('../191/guard.sql'));
  async function tickets() {
    const db = await pool.connect();
    try {
      await db.query('set role quota193');
      return (await db.query(claim)).rowCount;
    } finally {
      db.release(true);
    }
  }
  return {
    async begin(raw) {
      assert(await publish(pool, raw, true));
      assert.equal(
        (
          await pool.query(
            'select 1 from lab34.job where free_until is not null and allowance_stop>clock_timestamp()',
          )
        ).rowCount,
        1,
      );
    },
    async stop(pause) {
      if (baseline) return pause();
      return both(pause, async () => {
        if (await publish(pool, '')) return false;
        const check =
          await pool.query(`select 1 from lab34.job where singleton and journal->>'plan' is null
          and (journal->>'blocked')::bigint>0 and model_stop is null
          and free_until is null and allowance_stop is null`);
        return check.rowCount === 1;
      });
    },
    async stopped(raw) {
      assert.equal(await tickets(), baseline ? 1 : 0);
      console.log('tickets after receiver stop', baseline ? 1 : 0);
      if (!baseline) {
        assert.equal(await publish(pool, raw, true), false);
        assert.equal(await tickets(), 0);
      }
    },
    async restart(raw) {
      if (baseline) return;
      assert(await publish(pool, raw));
      assert.equal(await tickets(), 0);
      assert(await publish(pool, raw, true));
      assert.equal(await tickets(), 1);
      assert.equal(await tickets(), 0);
      console.log('new plan: 0 tickets before confirmation, 1 after, 0 duplicates, no model calls');
    },
  };
}
