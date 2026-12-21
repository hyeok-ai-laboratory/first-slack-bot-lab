import assert from 'node:assert/strict';
import { Worker } from 'node:worker_threads';
import { once } from 'node:events';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { PGlite } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite/vector';
import { cluster } from '../8/cluster.mjs';
import { importFlow } from '../support/n8n.mjs';
import { empty, counts } from '../206/cursor.mjs';
import { build } from '../210/flow.mjs';
import { sourceIds, documents, search } from '../211/search.mjs';
import { bind, reader } from '../213/paired.mjs';
import { prepare, change } from '../216/fixture.mjs';
import { schema, issue, restricted } from './control.mjs';

await cluster(async (lab) => {
  const { home, pool } = lab;
  await pool.query(schema());
  const engine = new PGlite({ extensions: { vector } });
  const worker = new Worker(new URL('./worker.mjs', import.meta.url), {
    workerData: { home, connection: await restricted(lab) },
  });
  try {
    const [{ upstream, gateway }] = await once(worker, 'message');
    await engine.exec('create extension vector');
    const log = join(home, 'requests');
    const folder = (name) => {
      const dir = join(home, name);
      mkdirSync(dir, { mode: 0o700 });
      return { ...lab, home: dir };
    };
    const ingest = await importFlow(folder('ingest'), build(gateway), 'Ingest219', 'collector');
    const flow = reader();
    const answer = await importFlow(folder('answer'), flow, 'Answer219');
    const state = { engine, pool };
    async function launch(name, withdrawn, at = 0, kind = null) {
      const dir = join(home, name);
      const fixture = prepare(dir, upstream);
      assert.equal(await issue(pool, dir, upstream, fixture.expected), true);
      writeFileSync(log, '');
      worker.postMessage({ home: dir, expected: fixture.expected, at, kind, withdrawn });
      await once(worker, 'message');
      return { dir, fixture };
    }
    function check(visible) {
      const rows = answer().runData[flow.nodes[2].name][0].data.main[0].map((i) => i.json);
      assert.equal(rows.length, 15);
      for (const [i, row] of rows.entries()) {
        const note = documents().find((d) => d.id === sourceIds[i % 6]);
        assert.deepEqual(
          row,
          visible.includes(i)
            ? { status: 'verified', source: note.id, revision: 1, quote: note.decision }
            : { status: 'unknown', source: null, revision: null, quote: null },
        );
      }
      console.log('verified', visible.length, 'unknown', 15 - visible.length);
    }
    async function collect(n, outcome, citations) {
      const result = ingest();
      assert.equal(result.runData['save' + n][0].data.main[0][0].json.outcome, outcome);
      assert.equal(readFileSync(log, 'utf8'), 'query\n'.repeat(n));
      assert.equal((await counts(pool))[1], citations);
      console.log(n, 'queries', outcome, citations);
    }
    async function stopped() {
      for (let i = 0; i < 100; i++) {
        if ((await pool.query('select 1 from lab217.slot where permit is null')).rowCount === 1)
          return;
        await delay(50);
      }
      throw Error('retirement not observed');
    }
    const { dir, fixture } = await launch('first', false);
    await collect(12, 'ready', 120);
    await bind(pool);
    assert.deepEqual(await search(state, 'prior'), Array(6).fill(true));
    check([0, 1, 2, 3, 4, 5]);
    change(dir, 'loss');
    await stopped();
    fixture.restore();
    check([]);
    assert.equal(readFileSync(log, 'utf8'), 'query\n'.repeat(12));
    console.log('idle retired, additional requests 0');
    await launch('last', false, 12, 'target');
    await collect(12, 'paused', 0);
    await stopped();
    check([]);
    await launch('recovery', true);
    await collect(12, 'ready', 119);
    assert.deepEqual(await search(state, 'fresh'), [false, true, true, true, true, true]);
    check([7, 8, 9, 10, 11]);
  } finally {
    await worker.terminate();
    await engine.close();
  }
}, empty);
