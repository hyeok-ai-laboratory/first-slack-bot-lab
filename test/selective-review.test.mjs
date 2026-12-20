import test from 'node:test';
import assert from 'node:assert/strict';
import { available } from '../experiments/8/cluster.mjs';
import { refresh } from '../experiments/18/setup.mjs';
import { review, correct, initial, revised } from '../experiments/38/setup.mjs';
import flow from '../workflows/selective-review.json' with { type: 'json' };

const scenario = (name, run) =>
  test(name, { skip: !available }, () =>
    review(async (lab) => {
      await lab.pool.query('select lab32.change(1,false)');
      await run(lab);
    }),
  );
const decide = async (pool, action, id = 'A', actor = 'reviewer', target = 'A') =>
  (await pool.query('select lab38.decide($1,$2,$3,$4) as result', [id, actor, target, action]))
    .rows[0].result;
const reissue = async (pool, id = 'A', actor = 'reviewer', target = 'A') =>
  (await pool.query('select * from lab38.reissue($1,$2,$3)', [id, actor, target])).rows;
const tasks = async (pool) =>
  (await pool.query('select status,revision from lab8.task order by id')).rows;
const waiting = { status: '대기', revision: 1 };

scenario('보류 뒤 재수집이 필요하고 동시 재발급 여섯 건에서 새 제안은 하나다', async ({ pool }) => {
  assert.equal(await decide(pool, 'hold'), 'held');
  assert.deepEqual(await reissue(pool), []);
  assert.equal(await refresh(pool, initial), 'ready');
  const fresh = (await Promise.all(Array.from({ length: 6 }, () => reissue(pool)))).flat();
  assert.equal(fresh.length, 1);
  const id = fresh[0].proposal;
  assert.notEqual(id, 'A');
  assert.equal(fresh[0].evidence, 'A → 진행');
  assert.equal(await decide(pool, 'approve'), 'already_held');
  assert.deepEqual(await tasks(pool), [waiting, waiting]);
  const outcomes = await Promise.all(Array.from({ length: 6 }, () => decide(pool, 'approve', id)));
  assert.equal(outcomes.filter((x) => x === 'applied').length, 1);
  assert.equal(outcomes.filter((x) => x === 'already_applied').length, 5);
  assert.deepEqual(await tasks(pool), [{ status: '진행', revision: 2 }, waiting]);
});

scenario(
  '수정 요청은 실제 결정 변경과 새 승인이 필요하고 반려는 재개할 수 없다',
  async ({ pool }) => {
    assert.equal(await decide(pool, 'edit'), 'revision_requested');
    assert.equal(await decide(pool, 'reject', 'B', 'reviewer', 'B'), 'rejected');
    await refresh(pool, initial);
    assert.deepEqual(await reissue(pool), []);
    await pool.query("update lab8.note set revision=2 where id='A'");
    await refresh(pool, [{ ...initial[0], revision: 2 }, initial[1]]);
    assert.deepEqual(await reissue(pool), []);
    await pool.query("update lab8.note set revision=3,decision='A → 완료' where id='A'");
    await refresh(pool, [{ ...revised[0], revision: 3 }, initial[1]]);
    assert.deepEqual(await reissue(pool, 'B', 'reviewer', 'B'), []);
    const [next] = await reissue(pool);
    assert.equal(next.before_status, '대기');
    assert.equal(next.after_status, '완료');
    assert.equal(next.evidence, 'A → 완료');
    assert.deepEqual(await tasks(pool), [waiting, waiting]);
    assert.equal(await decide(pool, 'approve', next.proposal), 'applied');
    assert.deepEqual(await tasks(pool), [{ status: '완료', revision: 2 }, waiting]);
  },
);

scenario(
  '권한과 대상, 수집 실패, 운영 중단, 새 제안 이후 확정 철회를 재검사한다',
  async ({ pool }) => {
    assert.equal(await decide(pool, 'edit', 'A', 'other'), 'denied');
    assert.equal(await decide(pool, 'edit', 'A', 'reviewer', 'B'), 'denied');
    assert.equal(await decide(pool, 'edit'), 'revision_requested');
    assert.equal(await refresh(pool, []), 'incomplete');
    assert.deepEqual(await reissue(pool), []);
    await correct(pool);
    assert.deepEqual(await reissue(pool, 'A', null), []);
    assert.deepEqual(await reissue(pool, 'A', 'reviewer', 'B'), []);
    await pool.query('select lab32.change(2,true)');
    assert.deepEqual(await reissue(pool), []);
    assert.equal(await decide(pool, 'hold', 'B', 'reviewer', 'B'), 'paused');
    await pool.query('select lab32.change(3,false)');
    const [next] = await reissue(pool);
    await refresh(pool, [{ ...revised[0], revision: 3, confirmed: false }, revised[1]]);
    assert.equal(await decide(pool, 'approve', next.proposal), 'stale');
    assert.deepEqual(await tasks(pool), [waiting, waiting]);
  },
);

scenario('선택을 한 번만 소비하고 이전 승인 경로와 제안 직접 수정을 차단한다', async ({ pool }) => {
  await pool.query("insert into lab38.choice values(true,'B','B','hold')");
  const c = await pool.connect();
  try {
    await c.query('set role workflow');
    for (const sql of [
      "select lab38.decide('B','reviewer','B','approve')",
      "select lab32.approve('B','reviewer','B')",
      "select lab8.decide('B','reviewer','B','approve')",
      "update lab8.proposal set state='pending'",
      'delete from lab38.choice',
    ])
      await assert.rejects(c.query(sql), { code: '42501' });
    const [, decision, receipt] = flow.nodes;
    const { rows } = await c.query(decision.parameters.query);
    assert.deepEqual(rows, [{ proposal: 'B', outcome: 'held' }]);
    assert.equal((await c.query(decision.parameters.query)).rowCount, 0);
    assert.deepEqual((await c.query(receipt.parameters.query, ['B', 'held'])).rows, [
      { state: 'held', ...waiting, verified: false },
    ]);
    assert.equal((await c.query(receipt.parameters.query, ['A', 'denied'])).rowCount, 0);
  } finally {
    c.release(true);
  }
});
