import assert from 'node:assert/strict';
import flow from '../../workflows/current-citation.json' with { type: 'json' };
import { importFlow } from '../support/n8n.mjs';
import { refresh } from '../18/setup.mjs';
import { pages, withdrawn, withAnswers } from './setup.mjs';

await withAnswers(async (lab, citation) => {
  const execute = await importFlow(lab, flow, 'CurrentCitation21');
  const name = flow.nodes.find((n) => n.id === 'read').name;
  async function check(phase, valid) {
    const cached = await lab.pool.query(
      "select citation from lab12.answers where status='verified'",
    );
    assert.deepEqual(cached.rows, [{ citation }]);
    const result = execute();
    assert.equal(result.lastNodeExecuted, name);
    const rows = result.runData[name][0].data.main[0].map((item) => item.json);
    assert.equal(rows.length, 8);
    assert.equal(rows[0].event_id, 'EvReply');
    for (const row of rows) {
      const ok = valid && row.event_id === 'EvReply';
      assert.equal(row.status, ok ? 'verified' : 'unknown');
      assert.deepEqual(row.citation, ok ? citation : null);
    }
    console.log(
      phase,
      'cached',
      cached.rowCount,
      'verified',
      Number(valid),
      'unknown',
      8 - Number(valid),
    );
  }
  assert.equal(await refresh(lab.pool, pages), 'ready');
  await check('ready', true);
  await lab.pool.query("select lab16.begin_read('manual')");
  await check('reading', false);
  assert.equal(await refresh(lab.pool, [pages[0]]), 'incomplete');
  await check('incomplete', false);
  assert.equal(await refresh(lab.pool, pages), 'ready');
  await check('recovered', true);
  assert.equal(await refresh(lab.pool, withdrawn), 'ready');
  await check('withdrawn', false);
});
