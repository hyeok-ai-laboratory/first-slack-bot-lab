import assert from 'node:assert/strict';
import { once } from 'node:events';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import { setTimeout as delay } from 'node:timers/promises';
import { PGlite } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite/vector';
import { cluster } from '../8/cluster.mjs';
import { importFlow } from '../support/n8n.mjs';
import { stamp } from '../181/binding.mjs';
import { empty, counts, start } from '../206/cursor.mjs';
import { search } from '../211/search.mjs';
import { reader, bind } from '../213/paired.mjs';
import { prepare } from '../216/fixture.mjs';
import { arm, collect } from '../217/check.mjs';
import { schema, issue, restricted } from '../219/control.mjs';
import { expiry, pulse } from './expiry.mjs';

await cluster(async (lab) => {
  const { home, pool } = lab;
  const engine = new PGlite({ extensions: { vector } });
  let worker;
  try {
    await engine.exec('create extension vector');
    await pool.query(schema());
    const flow = reader();
    const run = await importFlow(lab, flow, 'Signal221');
    function answer(visible) {
      const rows = run().runData[flow.nodes[2].name][0].data.main[0].map((i) => i.json);
      assert.equal(rows.length, 15);
      for (const [i, row] of rows.entries()) {
        if (visible.includes(i)) assert.equal(row.status, 'verified');
        else
          assert.deepEqual(row, { status: 'unknown', source: null, revision: null, quote: null });
      }
      console.log('verified', visible.length, 'unknown', 15 - visible.length);
    }
    async function launch(name) {
      worker = new Worker(new URL('../219/worker.mjs', import.meta.url), {
        workerData: { home, connection: await restricted(lab) },
      });
      const [{ upstream }] = await once(worker, 'message');
      const dir = join(home, name);
      const { expected } = prepare(dir, upstream);
      assert.equal(await issue(pool, dir, upstream, expected), true);
      worker.postMessage({ home: dir, expected });
      await once(worker, 'message');
      for (let i = 0; i < 60; i++) {
        if ((await pool.query('select lab217.valid() as ok')).rows[0].ok) return stamp(expected);
        await delay(50);
      }
      throw Error('no first signal');
    }
    await arm(pool, 'baseline');
    await collect(pool);
    await delay(3100);
    assert.deepEqual(await counts(pool), [120, 120]);
    console.log('deadline only, no signal: 120');
    await pool.query(expiry);
    const id = await launch('first');
    await collect(pool);
    await bind(pool);
    assert.deepEqual(await search({ pool, engine }, 'prior'), Array(6).fill(true));
    await delay(3400);
    answer([0, 1, 2, 3, 4, 5]);
    assert.equal(
      (
        await pool.query(
          "select last_seen > since + interval '3 seconds' as refreshed from lab217.slot",
        )
      ).rows[0].refreshed,
      true,
    );
    await worker.terminate();
    worker = null;
    await delay(3200);
    assert.equal(
      (await pool.query('select permit=$1 as unchanged from lab217.slot', [id])).rows[0].unchanged,
      true,
    );
    assert.deepEqual(await counts(pool), [120, 0]);
    assert.equal(await pulse(pool, id), false);
    await assert.rejects(start(pool), /collection paused/);
    console.log('terminated, no stop: 0, late signal rejected');
    answer([]);
    await launch('recovered');
    assert.deepEqual(await counts(pool), [120, 0]);
    await collect(pool, true);
    assert.deepEqual(await search({ pool, engine }, 'fresh'), [
      false,
      true,
      true,
      true,
      true,
      true,
    ]);
    answer([7, 8, 9, 10, 11]);
  } finally {
    await worker?.terminate();
    await engine.close();
  }
}, empty);
