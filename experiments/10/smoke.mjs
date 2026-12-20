import assert from 'node:assert/strict';
import flow from '../../workflows/private-mention.json' with { type: 'json' };
import { cluster } from '../8/cluster.mjs';
import { importFlow } from '../support/n8n.mjs';

await cluster(
  async (lab) => {
    const execute = await importFlow(lab, flow, 'MentionLabTest10');
    for (const inserted of [2, 0]) {
      const result = execute();
      const sink = flow.nodes.find((n) => n.id === 'save');
      assert.equal(result.lastNodeExecuted, sink.name);
      assert.deepEqual(result.runData[sink.name][0].data.main[0][0].json, { inserted });
      const { rows } = await lab.pool.query('select * from lab10.inbox order by event_id');
      assert.deepEqual(rows, [
        { event_id: 'EvReply', channel: 'CLABONLY', thread_ts: '1700000000.000001', intent: 'why' },
        {
          event_id: 'EvRoot',
          channel: 'CLABONLY',
          thread_ts: '1700000000.000001',
          intent: 'preview',
        },
      ]);
      console.log('n8n inserted', inserted, 'total', rows.length);
    }
  },
  new URL('./inbox.sql', import.meta.url),
);
