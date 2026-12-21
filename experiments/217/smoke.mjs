import assert from 'node:assert/strict';
import { cluster } from '../8/cluster.mjs';
import { importFlow } from '../support/n8n.mjs';
import { PGlite } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite/vector';
import { empty, start } from '../206/cursor.mjs';
import { search } from '../211/search.mjs';
import { install, reader, bind } from '../213/paired.mjs';
import { policy, collect, arm, submit } from './check.mjs';

await cluster(async (lab) => {
  let db = lab.pool;
  const engine = new PGlite({ extensions: { vector } });
  try {
    await engine.exec('create extension vector');
    await db.query(install());
    const flow = reader();
    const run = await importFlow(lab, flow, 'PausedSearch217');
    function answer(label, visible) {
      const rows = run().runData[flow.nodes[2].name][0].data.main[0].map((i) => i.json);
      assert.equal(rows.length, 15);
      for (const [i, row] of rows.entries()) {
        if (visible.includes(i)) assert.equal(row.status, 'verified');
        else
          assert.deepEqual(row, { status: 'unknown', source: null, revision: null, quote: null });
      }
      console.log(label, 'verified', visible.length);
    }
    await collect(db);
    await bind(db);
    assert.deepEqual(await search({ pool: db, engine }, 'prior'), Array(6).fill(true));
    // No HTTP requests are sent while the original SQL answers cached questions.
    answer('original offline', [0, 1, 2, 3, 4, 5]);
    await db.query(policy);
    answer('blocked', []);
    assert.equal(await arm(db, 'one'), true);
    answer('renewed before collection', []);
    const t = await start(db);
    assert.equal((await submit(db, t, 1)).outcome, 'next');
    await db.query('select lab217.stop()');
    assert.equal((await submit(db, t, 2)).outcome, 'paused');
    db = await lab.restart();
    assert.equal(await arm(db, 'one'), false);
    assert.equal(await arm(db, 'two'), true);
    assert.equal((await submit(db, t, 2)).outcome, 'superseded');
    await collect(db, true);
    assert.deepEqual(await search({ pool: db, engine }, 'fresh'), [
      false,
      true,
      true,
      true,
      true,
      true,
    ]);
    answer('recovered', [7, 8, 9, 10, 11]);
    db = await lab.restart();
    answer('restarted without new permit', []);
  } finally {
    await engine.close();
  }
}, empty);
