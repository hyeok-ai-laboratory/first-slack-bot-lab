import assert from 'node:assert/strict';
import { importFlow } from '../support/n8n.mjs';
import { refresh } from '../18/setup.mjs';
import { withSearch, search } from './search.mjs';
import { pages, index, withdrawn } from './sample.mjs';
import flow from '../../workflows/verified-vector.json' with { type: 'json' };

await withSearch(async (lab) => {
  const { pool, engine } = lab;
  console.log(
    'pgvector',
    (await engine.query("select extversion from pg_extension where extname='vector'")).rows[0]
      .extversion,
  );
  const execute = await importFlow(lab, flow, 'VectorLab48');
  const name = flow.nodes[1].name;
  function check(stage, page) {
    const result = execute();
    assert.equal(result.lastNodeExecuted, name);
    const rows = result.runData[name][0].data.main[0].map((item) => item.json);
    assert.deepEqual(rows, [
      page
        ? { status: 'verified', source: page.id, revision: page.revision, quote: page.decision }
        : { status: 'unknown', source: null, revision: null, quote: null },
    ]);
    console.log(stage, rows[0].status);
  }
  assert.equal(await refresh(pool, pages), 'ready');
  await search(lab, () => index, [1, 0]);
  check('current', pages[0]);
  await search(lab, () => index, [1, 1]);
  check('tie');
  await search(lab, () => index, [1, 0]);
  assert.equal(await refresh(pool, [pages[0]]), 'incomplete');
  check('incomplete');
  assert.equal(await refresh(pool, pages), 'ready');
  await search(lab, () => index, [1, 0]);
  assert.equal(await refresh(pool, withdrawn), 'ready');
  check('withdrawn');
  await search(lab, () => index, [0, 1]);
  check('fresh', pages[1]);
});
