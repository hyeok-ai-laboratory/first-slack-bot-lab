import assert from 'node:assert/strict';
import flow from '../../workflows/guarded-approval.json' with { type: 'json' };
import { importFlow } from '../support/n8n.mjs';
import { integrated, refresh, documents } from './setup.mjs';
await integrated(async (lab) => {
  const execute = await importFlow(lab, flow, 'GuardApprovalLab18');
  function check(outcome, applied) {
    const result = execute();
    const [decision, receipt] = flow.nodes
      .slice(1, 3)
      .map((n) => result.runData[n.name][0].data.main[0][0].json);
    assert.equal(decision.outcome, outcome);
    assert.deepEqual(
      receipt,
      applied
        ? { state: 'applied', status: '진행', revision: 2, verified: true }
        : { state: 'pending', status: '대기', revision: 1, verified: false },
    );
    console.log(outcome, receipt.state, receipt.revision, receipt.verified);
  }
  assert.equal(await refresh(lab.pool, [documents[0]]), 'incomplete');
  check('awaiting_sync', false);
  assert.equal(await refresh(lab.pool), 'ready');
  check('applied', true);
  check('already_applied', true);
});
