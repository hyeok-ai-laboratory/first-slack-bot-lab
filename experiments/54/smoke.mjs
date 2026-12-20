import assert from 'node:assert/strict';
import { importFlow } from '../support/n8n.mjs';
import { refresh } from '../18/setup.mjs';
import { withdrawn } from '../48/sample.mjs';
import { trial, claim } from './setup.mjs';
import flow from '../../workflows/citation-dispatch.json' with { type: 'json' };

export async function reader(lab) {
  const execute = await importFlow(lab, flow, 'CitationDispatch54');
  return () => {
    const r = execute();
    const name = flow.nodes[1].name;
    assert.equal(r.lastNodeExecuted, name);
    return r.runData[name][0].data.main[0].map((row) => row.json);
  };
}

if (import.meta.main)
  await trial(async (lab, prepare) => {
    const read = await reader(lab);
    for (const event of ['EvNow', 'EvLate', 'EvTamper']) assert(await prepare(event));
    assert.equal(await prepare('EvWrong', [0, 1]), false);
    await lab.pool.query("update inbox set reply='other' where id='EvTamper'");
    const rows = read();
    assert.deepEqual(rows, [{ id: 'EvLate' }, { id: 'EvNow' }]);
    const results = await Promise.all(Array.from({ length: 6 }, () => claim(lab.pool, rows[1].id)));
    assert.equal(
      results.reduce((a, b) => a + b),
      1,
    );
    assert.equal(await refresh(lab.pool, withdrawn), 'ready');
    assert.equal(await claim(lab.pool, rows[0].id), 0);
    assert.deepEqual(read(), []);
    console.log('n8n candidates 2/4, concurrent claims 1/6, withdrawn claims 0, remaining 0');
  });
