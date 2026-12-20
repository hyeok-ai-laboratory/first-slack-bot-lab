import assert from 'node:assert/strict';
import { importFlow } from '../support/n8n.mjs';
import { ask, isolated, requests } from './search.mjs';
import { pages, withdrawn } from '../48/sample.mjs';
import { refresh } from '../18/setup.mjs';
import flow from '../../workflows/thread-search.json' with { type: 'json' };

await isolated(async (lab) => {
  const { pool } = lab;
  const execute = await importFlow(lab, flow, 'ThreadSearch50');
  const name = flow.nodes[2].name;
  function check(stage, expected) {
    const result = execute();
    assert.equal(result.lastNodeExecuted, name);
    const rows = result.runData[name][0].data.main[0].map((item) => item.json);
    assert.equal(rows.length, 8);
    for (const [i, row] of rows.entries()) {
      const page = pages[i % 2];
      const visible = expected.includes(i);
      assert.deepEqual(
        row,
        visible
          ? { status: 'verified', source: page.id, revision: page.revision, quote: page.decision }
          : { status: 'unknown', source: null, revision: null, quote: null },
      );
    }
    console.log(stage, 'verified', expected.length, 'unknown', 8 - expected.length);
  }
  const matched = await Promise.all(requests.map((q, i) => ask(lab, q, i % 2 ? [0, 1] : [1, 0])));
  assert(matched.every(Boolean));
  check('six', [0, 1, 2, 3, 4, 5]);
  await pool.query("update lab50.root set active=false where thread='Thread0'");
  check('closed', [1, 2, 3, 4, 5]);
  await refresh(pool, withdrawn);
  check('new collection', []);
});
