import assert from 'node:assert/strict';
import { importFlow } from '../support/n8n.mjs';
import flow from '../../workflows/selective-review.json' with { type: 'json' };
import { review, correct } from './setup.mjs';

await review(async (lab) => {
  const { pool } = lab;
  await pool.query('select lab32.change(1,false)');
  const execute = await importFlow(lab, flow, 'SelectiveReview38');
  async function choose(id, target, action, expected, verified = false) {
    await pool.query('insert into lab38.choice values(true,$1,$2,$3)', [id, target, action]);
    const result = execute();
    const [decision, receipt] = flow.nodes
      .slice(1, 3)
      .map((n) => result.runData[n.name][0].data.main[0][0].json);
    assert.equal(decision.outcome, expected);
    assert.equal(receipt.verified, verified);
    assert.equal(receipt.status, verified ? '완료' : '대기');
    assert.equal(receipt.revision, verified ? 2 : 1);
    console.log(action, decision.outcome, receipt.status, receipt.revision, receipt.verified);
  }
  await choose('A', 'A', 'edit', 'revision_requested');
  await choose('B', 'B', 'reject', 'rejected');
  await correct(pool);
  const {
    rows: [preview],
  } = await pool.query("select * from lab38.reissue('A','reviewer','A')");
  assert.equal(preview.evidence, 'A → 완료');
  assert.equal(preview.before_status, '대기');
  assert.equal(preview.after_status, '완료');
  await choose('A', 'A', 'approve', 'already_revision_requested');
  await choose(preview.proposal, 'A', 'approve', 'applied', true);
  await choose(preview.proposal, 'A', 'approve', 'already_applied', true);
  assert.deepEqual((await pool.query('select status, revision from lab8.task order by id')).rows, [
    { status: '완료', revision: 2 },
    { status: '대기', revision: 1 },
  ]);
});
