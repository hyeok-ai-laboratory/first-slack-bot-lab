import assert from 'node:assert/strict';
import { Worker } from 'node:worker_threads';
import { once } from 'node:events';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { cluster } from '../8/cluster.mjs';
import { importFlow } from '../support/n8n.mjs';
import { empty, counts } from '../206/cursor.mjs';
import { build, schema } from './flow.mjs';

await cluster(async (lab) => {
  let db = lab.pool;
  await db.query(schema());
  const worker = new Worker(new URL('./server.mjs', import.meta.url), { workerData: lab.home });
  try {
    const [port] = await once(worker, 'message');
    const run = await importFlow(lab, build(port), 'CursorHttpLab210');
    async function check(label, count, outcome, total, citations) {
      const log = join(lab.home, 'requests');
      writeFileSync(log, '');
      writeFileSync(join(lab.home, 'mode'), label);
      const { runData } = run();
      const requests = readFileSync(log, 'utf8');
      assert.equal(requests, 'query\n'.repeat(count));
      const ticket = runData.save1[0].data.main[0][0].json.ticket;
      for (let i = 1; i <= count; i++) {
        const row = runData['save' + i][0].data.main[0][0].json;
        assert.equal(row.ticket, ticket);
        assert.equal(row.outcome, i === count ? outcome : 'next');
      }
      assert.equal(runData['http' + (count + 1)], undefined);
      assert.deepEqual(await counts(db), [total, citations]);
      console.log(label, count, outcome, total, citations);
    }
    await check('old', 12, 'ready', 120, 120);
    await check('lost', 2, 'incomplete', 120, 0);
    db = await lab.restart();
    await check('old', 12, 'stale', 120, 0);
    await check('limited', 2, 'incomplete', 120, 0);
    await check('moved', 1, 'incomplete', 120, 0);
    await check('repeat', 3, 'cursor', 120, 0);
    await check('changed', 12, 'changed', 120, 0);
    await check('current', 12, 'ready', 121, 119);
  } finally {
    await worker.terminate();
  }
}, empty);
