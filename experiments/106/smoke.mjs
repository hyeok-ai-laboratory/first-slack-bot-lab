import assert from 'node:assert/strict';
import history from '../../workflows/note-history.json' with { type: 'json' };
import approval from '../../workflows/guarded-approval.json' with { type: 'json' };
import { cluster } from '../8/cluster.mjs';
import { importFlow } from '../support/n8n.mjs';
import { integrated, refresh } from '../18/setup.mjs';
import { pages } from '../48/sample.mjs';
import { trial, claim } from '../54/setup.mjs';
import { reader } from '../54/smoke.mjs';
import { a, b, agreement, link } from './pair.mjs';

await cluster(
  async (lab) => {
    const { pool } = lab;
    await link(pool);
    const execute = await importFlow(lab, history, 'NoteHistoryLab16');
    const check = (expected) => {
      const result = execute();
      const name = history.nodes.find((n) => n.id === 'save').name;
      assert.equal(result.lastNodeExecuted, name);
      assert.equal(result.runData[name][0].data.main[0][0].json.outcome, expected);
      console.log('collection', expected);
    };
    await pool.query(
      "insert into lab16.source values ('A',1,true,'A → 진행'),('B',1,true,'A → 완료')",
    );
    check('task_conflict');
    await pool.query("delete from lab16.source where id='B'");
    check('incomplete');
    await pool.query("insert into lab16.source values ('B',2,true,'A → 진행')");
    check('ready');
  },
  new URL('../16/history.sql', import.meta.url),
);

await integrated(async (lab) => {
  await link(lab.pool);
  const execute = await importFlow(lab, approval, 'GuardApprovalLab18');
  const check = async (pair, state, outcome, applied) => {
    assert.equal(await refresh(lab.pool, pair), state);
    const result = execute();
    const [action, receipt] = approval.nodes
      .slice(1, 3)
      .map((n) => result.runData[n.name][0].data.main[0][0].json);
    assert.equal(action.outcome, outcome);
    assert.deepEqual(
      receipt,
      applied
        ? { state: 'applied', status: '진행', revision: 2, verified: true }
        : { state: 'pending', status: '대기', revision: 1, verified: false },
    );
    console.log('approval', state, outcome, receipt.revision, receipt.verified);
  };
  await check([b, a], 'task_conflict', 'awaiting_sync', false);
  await check([a], 'incomplete', 'awaiting_sync', false);
  await check([a, agreement], 'ready', 'applied', true);
});

await trial(async (lab, prepare) => {
  const { pool } = lab;
  const read = await reader(lab);
  // Replace the independent B fixture with a newer draft for task A.
  await link(pool);
  const draft = { ...b, revision: 2, confirmed: false };
  const first = pages[0];
  assert.equal(await refresh(pool, [first, draft]), 'ready');
  assert(await prepare('EvBefore'));
  assert.deepEqual(read(), [{ id: 'EvBefore' }]);
  assert.equal(await refresh(pool, [first, { ...b, revision: 3 }]), 'task_conflict');
  assert.equal(await claim(pool, 'EvBefore'), 0);
  assert.equal(await prepare('EvConflict'), false);
  assert.deepEqual(read(), []);
  assert.equal(await refresh(pool, [first]), 'incomplete');
  assert.equal(await prepare('EvMissing'), false);
  assert.equal(await refresh(pool, [first, { ...draft, revision: 4 }]), 'ready');
  assert(await prepare('EvAfter'));
  assert.deepEqual(read(), [{ id: 'EvAfter' }]);
  assert.equal(await claim(pool, 'EvBefore'), 0);
  assert.equal(await claim(pool, 'EvAfter'), 1);
  console.log('citation candidates 1 → 0 → 1, old claims 0, missing matches 0, new claims 1');
});
