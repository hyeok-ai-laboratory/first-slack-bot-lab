import test from 'node:test';
import assert from 'node:assert/strict';
import { available } from '../experiments/8/cluster.mjs';
import { integrated, refresh } from '../experiments/18/setup.mjs';
import { a, b, agreement, link } from '../experiments/106/pair.mjs';
import flow from '../workflows/guarded-approval.json' with { type: 'json' };

function scenario(name, run) {
  test(name, { skip: !available }, () => integrated(run));
}
const approve = async (pool) => (await pool.query(flow.nodes[1].parameters.query)).rows[0].outcome;
const receipt = async (pool) => (await pool.query(flow.nodes[2].parameters.query)).rows[0];
const citations = async (pool) =>
  (await pool.query('select id from lab16.citable order by id')).rows.map((r) => r.id);

scenario(
  '한 업무의 확정 결정이 충돌하면 순서와 재기동에 관계없이 인용과 승인을 막는다',
  async ({ pool, restart }) => {
    await link(pool);
    for (const pair of [
      [a, b],
      [b, a],
    ]) {
      const state = await refresh(pool, pair);
      const before = await citations(pool);
      const decision = await approve(pool);
      assert.deepEqual(
        [state, before, decision, (await receipt(pool)).revision],
        ['task_conflict', [], 'awaiting_sync', 1],
      );
    }
    assert.equal((await pool.query('select 1 from lab16.history')).rowCount, 0);
    const db = await restart();
    assert.deepEqual(await citations(db), []);
    assert.equal(await approve(db), 'awaiting_sync');
    assert.equal(await refresh(db, [a, { ...agreement, revision: 1 }]), 'conflict');
    assert.equal(await refresh(db, [a]), 'incomplete');
    assert.equal(await approve(db), 'awaiting_sync');
    assert.equal(await refresh(db, [a, agreement]), 'ready');
    assert.deepEqual(await citations(db), ['A', 'B']);
    const answers = await Promise.all(Array.from({ length: 6 }, () => approve(db)));
    assert.equal(answers.filter((v) => v === 'applied').length, 1);
    assert.deepEqual(await receipt(db), {
      state: 'applied',
      status: '진행',
      revision: 2,
      verified: true,
    });
  },
);

scenario('다른 업무의 결정은 충돌하지 않고 수집 역할은 연결을 바꿀 수 없다', async ({ pool }) => {
  const client = await pool.connect();
  try {
    await client.query('set role collector');
    await assert.rejects(link(client), { code: '42501' });
  } finally {
    client.release(true);
  }
  assert.equal(await refresh(pool, [a, { ...b, decision: 'B → 완료' }]), 'ready');
  assert.deepEqual(await citations(pool), ['A', 'B']);
  assert.equal(await refresh(pool, [a, { ...agreement, task: 'A' }]), 'invalid');
  assert.deepEqual(await citations(pool), []);
});

scenario(
  '다른 문서의 초안은 제외하고 확정 충돌 후 이전 묶음과 부분 철회를 차단한다',
  async ({ pool }) => {
    await link(pool);
    const draft = { ...b, confirmed: false };
    assert.equal(await refresh(pool, [a, draft]), 'ready');
    assert.deepEqual(await citations(pool), ['A']);
    const confirmed = { ...b, revision: 2 };
    assert.equal(await refresh(pool, [a, confirmed]), 'task_conflict');
    assert.equal(await refresh(pool, [draft, a]), 'stale');
    const withdrawn = { ...draft, revision: 3 };
    assert.equal(await refresh(pool, [withdrawn]), 'incomplete');
    assert.deepEqual(await citations(pool), []);
    assert.equal(await refresh(pool, [a, confirmed]), 'stale');
    assert.equal(await refresh(pool, [a, withdrawn]), 'ready');
    assert.deepEqual(await citations(pool), ['A']);
  },
);
