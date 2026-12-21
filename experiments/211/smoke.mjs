import assert from 'node:assert/strict';
import { importFlow } from '../support/n8n.mjs';
import original from '../../workflows/thread-search.json' with { type: 'json' };
import {
  experiment,
  sourceIds,
  inputs,
  search,
  collect,
  interrupt,
  index,
  documents,
} from './search.mjs';

const flow = structuredClone(original);
const prior = inputs('prior');
const cases = [
  ...prior,
  ...inputs('fresh'),
  ...inputs('partial'),
  inputs('late')[2],
  { ...prior[0], actor: prior[1].actor },
  { ...prior[0], thread: prior[1].thread },
];
flow.nodes[1].parameters.jsCode = 'return ' + JSON.stringify(cases) + '.map(json=>({json}));';

await experiment(async (lab) => {
  const run = await importFlow(lab, flow, 'BatchCitation211');
  const none = Array(6).fill(false);
  function check(label, visible) {
    const data = run().runData[flow.nodes[2].name][0].data.main[0].map((i) => i.json);
    assert.equal(data.length, cases.length);
    for (const [i, row] of data.entries()) {
      const page = documents().find((d) => d.id === sourceIds[i % 6]);
      assert.deepEqual(
        row,
        visible.includes(i)
          ? { status: 'verified', source: page.id, revision: page.revision, quote: page.decision }
          : { status: 'unknown', source: null, revision: null, quote: null },
      );
    }
    console.log(label, 'verified', visible.length, 'unknown', data.length - visible.length);
    return data;
  }
  assert.deepEqual(await search(lab, 'prior'), Array(6).fill(true));
  const cached = check('original', [0, 1, 2, 3, 4, 5]);
  await interrupt(lab);
  assert.equal(cached.filter((r) => r.status === 'verified').length, 6);
  check('interrupted', []);
  lab.pool = await lab.restart();
  check('restarted', []);
  assert.equal(await collect(lab.pool, false), 'stale');
  check('older', []);
  assert.equal(await collect(lab.pool, true), 'ready');
  assert.deepEqual(await search(lab, 'partial', index().slice(0, -1)), none);
  assert.deepEqual(await search(lab, 'fresh'), [false, true, true, true, true, true]);
  assert.deepEqual(await search(lab, 'prior'), none);
  check('recovered', [7, 8, 9, 10, 11]);
});
