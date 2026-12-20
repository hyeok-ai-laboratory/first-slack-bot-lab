import assert from 'node:assert/strict';
import { importFlow } from '../support/n8n.mjs';
import flow from '../../workflows/approval-recovery.json' with { type: 'json' };
import { cluster, seed } from './cluster.mjs';

await cluster(async ({ home, config, pool }) => {
  await seed(pool, 'sample');
  const execute = await importFlow({ home, config, pool }, flow, 'ApprovalLabTest8');
  const nodes = flow.nodes.filter((n) => n.type === 'n8n-nodes-base.postgres');
  for (const outcome of ['applied', 'already_applied']) {
    const result = execute();
    const [decision, receipt] = nodes.map((n) => result.runData[n.name][0].data.main[0][0].json);
    assert.equal(decision.outcome, outcome);
    assert.deepEqual(receipt, { state: 'applied', status: '진행', revision: 2, verified: true });
    console.log('n8n', outcome, receipt);
  }
});
