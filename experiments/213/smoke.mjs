import assert from 'node:assert/strict';
import { Worker } from 'node:worker_threads';
import { once } from 'node:events';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite/vector';
import { cluster } from '../8/cluster.mjs';
import { importFlow } from '../support/n8n.mjs';
import { ask } from '../50/search.mjs';
import { empty, counts } from '../206/cursor.mjs';
import { build } from '../210/flow.mjs';
import { index, inputs, search, sourceIds, documents } from '../211/search.mjs';
import { install, permissions, bind, reader } from './paired.mjs';

await cluster(async (lab) => {
  const engine = new PGlite({ extensions: { vector } });
  const server = new Worker(new URL('../210/server.mjs', import.meta.url), {
    workerData: lab.home,
  });
  try {
    const [port] = await once(server, 'message');
    await engine.exec('create extension vector');
    await lab.pool.query(install());
    const state = { pool: lab.pool, engine };
    const isolated = (role) => {
      const home = join(lab.home, role);
      mkdirSync(home, { mode: 0o700 });
      return { ...lab, home };
    };
    const ingest = await importFlow(isolated('collect'), build(port), 'CollectLab213', 'collector');
    const flow = reader();
    const answer = await importFlow(isolated('read'), flow, 'ReadLab213');
    async function checkRoles() {
      assert.deepEqual(await permissions(state.pool), {
        collect: true,
        answer_as_collector: false,
        answer: true,
        start_as_reader: false,
        save_as_reader: false,
        all_notes: false,
      });
    }
    async function collect(mode, n, expected, numbers) {
      const path = join(lab.home, 'requests');
      writeFileSync(path, '');
      writeFileSync(join(lab.home, 'mode'), mode);
      const result = ingest();
      assert.equal(result.runData['save' + n][0].data.main[0][0].json.outcome, expected);
      assert.equal(readFileSync(path, 'utf8'), 'query\n'.repeat(n));
      assert.deepEqual(await counts(state.pool), numbers);
      console.log(mode, n, expected, numbers[1]);
    }
    function verify(visible) {
      const rows = answer().runData[flow.nodes[2].name][0].data.main[0].map((i) => i.json);
      assert.equal(rows.length, 15);
      for (const [i, row] of rows.entries()) {
        const note = documents().find((d) => d.id === sourceIds[i % 6]);
        assert.deepEqual(
          row,
          visible.includes(i)
            ? { status: 'verified', source: note.id, revision: note.revision, quote: note.decision }
            : { status: 'unknown', source: null, revision: null, quote: null },
        );
      }
      console.log('verified', visible.length, 'unknown', rows.length - visible.length);
    }
    await checkRoles();
    await collect('old', 12, 'ready', [120, 120]);
    await bind(state.pool);
    assert.deepEqual(await search(state, 'prior'), Array(6).fill(true));
    verify([0, 1, 2, 3, 4, 5]);
    const late = await ask(state, inputs('late')[0], [1, 0], async () => {
      await collect('lost', 2, 'incomplete', [120, 0]);
      return index();
    });
    assert.equal(late, false);
    verify([]);
    state.pool = await lab.restart();
    await checkRoles();
    verify([]);
    await collect('old', 12, 'stale', [120, 0]);
    verify([]);
    await collect('current', 12, 'ready', [121, 119]);
    assert.deepEqual(await search(state, 'fresh'), [false, true, true, true, true, true]);
    verify([7, 8, 9, 10, 11]);
    console.log('separate roles verified before and after restart');
  } finally {
    await server.terminate();
    await engine.close();
  }
}, empty);
