import assert from 'node:assert/strict';
import flow from '../../workflows/thread-evidence.json' with { type: 'json' };
import { importFlow } from '../support/n8n.mjs';
import { withSample } from './sample.mjs';
await withSample(async (lab, citation) => {
  const execute = await importFlow(lab, flow, 'ThreadEvidence12');
  const cached = await lab.pool.query(`select q.event_id,p.quote from lab10.inbox q
 join lab10.inbox r using (channel,thread_ts)
 join lab12.proposal p on p.root_event=r.event_id
 where q.intent='why' and r.intent='preview'`);
  assert.equal(cached.rows.length, 7);
  for (const valid of [true, false]) {
    if (!valid) await lab.pool.query("update lab12.note set confirmed=false where id='note-A'");
    const result = execute();
    const name = flow.nodes.find((n) => n.id === 'read').name;
    assert.equal(result.lastNodeExecuted, name);
    const rows = result.runData[name][0].data.main[0].map((item) => item.json);
    assert.equal(rows.length, 8);
    assert.equal(rows[0].event_id, 'EvReply');
    for (const row of rows) {
      const ok = valid && row.event_id === 'EvReply';
      assert.equal(row.status, ok ? 'verified' : 'unknown');
      assert.deepEqual(row.citation, ok ? citation : null);
    }
    const wrong = cached.rows.filter(
      (c) => !rows.some((r) => r.event_id === c.event_id && r.citation?.quote === c.quote),
    );
    assert.equal(wrong.length, 7 - Number(valid));
    console.log(
      'cached',
      cached.rows.length,
      'unsupported',
      wrong.length,
      'verified',
      Number(valid),
      'unknown',
      8 - Number(valid),
    );
  }
});
