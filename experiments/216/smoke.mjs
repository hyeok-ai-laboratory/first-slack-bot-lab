import assert from 'node:assert/strict';
import { Worker } from 'node:worker_threads';
import { once } from 'node:events';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { cluster } from '../8/cluster.mjs';
import { importFlow } from '../support/n8n.mjs';
import { empty, counts } from '../206/cursor.mjs';
import { build, schema } from '../210/flow.mjs';
import { prepare } from './fixture.mjs';

await cluster(async (lab) => {
  const { home, pool } = lab;
  const worker = new Worker(new URL('./worker.mjs', import.meta.url), { workerData: home });
  try {
    const [{ upstream, gateway }] = await once(worker, 'message');
    await pool.query(schema());
    const log = join(home, 'requests');
    async function scenario(run, label, at, kind, queries, ready, restore = false) {
      const dir = join(home, label);
      const fixture = prepare(dir, upstream);
      async function execute(name, n, ok, inject) {
        writeFileSync(log, '');
        worker.postMessage({ home: dir, expected: fixture.expected, at: inject, kind });
        await once(worker, 'message');
        const result = run();
        const last = ok ? 12 : Math.max(n, 1);
        assert.equal(readFileSync(log, 'utf8'), 'query\n'.repeat(n));
        assert.equal(
          result.runData['save' + last][0].data.main[0][0].json.outcome,
          ok ? 'ready' : 'incomplete',
        );
        assert.deepEqual(await counts(pool), [120, ok ? 120 : 0]);
        console.log(name, n, 'queries', ok ? 120 : 0, 'citations');
      }
      await execute(label, queries, ready, at);
      if (restore) {
        fixture.restore();
        await execute(label + ' restored', 0, false, 0);
      }
    }
    const original = await importFlow(lab, build(upstream), 'Original216');
    await scenario(original, 'original', 1, 'loss', 12, true);
    const run = await importFlow(lab, build(gateway), 'Guarded216');
    await scenario(run, 'normal', 0, null, 12, true);
    await scenario(run, 'loss', 1, 'loss', 1, false, true);
    await scenario(run, 'target', 12, 'target', 12, false, true);
    await scenario(run, 'cap', 6, 'cap', 6, false);
  } finally {
    await worker.terminate();
  }
}, empty);
