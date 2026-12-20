import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { available } from '../experiments/8/cluster.mjs';
import { controlled } from '../experiments/32/setup.mjs';
import flow from '../workflows/controlled-approval.json' with { type: 'json' };

const approve = flow.nodes.find((n) => n.id === 'approve').parameters.query;
const read = flow.nodes.find((n) => n.id === 'receipt').parameters.query;
const resume = 'select lab32.change(1,false) as revision';
const pause = 'select lab32.change(2,true) as revision';
function scenario(name, run) {
  test(name, { skip: !available }, () => controlled(run));
}

scenario('중지 시 기존 경로의 변경을 막고 재개는 승인과 분리한다', async ({ pool }) => {
  const c = await pool.connect();
  try {
    await c.query('begin');
    assert.equal(
      (await c.query("select lab18.approve('A','reviewer','A') as result")).rows[0].result,
      'applied',
    );
    await c.query('rollback');
    await c.query('set role workflow');
    for (const sql of [
      resume,
      "select lab18.approve('A','reviewer','A')",
      "select lab8.decide('A','reviewer','A','approve')",
      'update lab32.control set paused=false',
    ])
      await assert.rejects(c.query(sql), { code: '42501' });
    assert.equal((await c.query(approve)).rows[0].outcome, 'paused');
    await c.query('set role operator32');
    await assert.rejects(c.query(approve), { code: '42501' });
    await assert.rejects(c.query("update lab8.task set status='완료'"), { code: '42501' });
    assert.equal((await c.query(resume)).rows[0].revision, '2');
    await c.query('set role workflow');
    assert.equal((await c.query(read)).rows[0].revision, 1);
    assert.equal((await c.query(approve)).rows[0].outcome, 'applied');
  } finally {
    c.release(true);
  }
});

scenario(
  '동일 버전의 전환 6개 중 한 건만 적용하며 과거 재개는 중지를 취소하지 못한다',
  async ({ pool, restart }) => {
    const changes = await Promise.all(Array.from({ length: 6 }, () => pool.query(resume)));
    assert.equal(changes.filter((r) => r.rows[0].revision === '2').length, 1);
    assert.equal((await pool.query(pause)).rows[0].revision, '3');
    const next = await restart();
    assert.equal((await next.query(resume)).rows[0].revision, null);
    assert.equal((await next.query(approve)).rows[0].outcome, 'paused');
    assert.equal((await next.query(read)).rows[0].revision, 1);
    await next.query('delete from lab32.control');
    assert.equal((await next.query(approve)).rows[0].outcome, 'paused');
  },
);

async function contend(pool, first, second) {
  const a = await pool.connect(),
    b = await pool.connect();
  try {
    await a.query('begin');
    await a.query(first);
    const pending = b.query(second);
    try {
      for (let i = 0; i < 100; i++) {
        const {
          rows: [r],
        } = await pool.query('select $1::int=any(pg_blocking_pids($2)) as waiting', [
          a.processID,
          b.processID,
        ]);
        if (r.waiting) {
          await a.query('commit');
          return (await pending).rows[0];
        }
        await wait(10);
      }
      assert.fail('잠금 대기가 관측되지 않음');
    } finally {
      await a.query('rollback');
      await pending;
    }
  } finally {
    a.release(true);
    b.release(true);
  }
}
scenario('중지 트랜잭션 뒤 대기하던 승인은 쓰지 않는다', async ({ pool }) => {
  await pool.query(resume);
  assert.equal((await contend(pool, pause, approve)).outcome, 'paused');
  assert.equal((await pool.query(read)).rows[0].revision, 1);
});
scenario('먼저 시작한 승인 커밋 후 중지가 완료되고 이후 쓰기는 차단된다', async ({ pool }) => {
  await pool.query(resume);
  assert.equal((await contend(pool, approve, pause)).revision, '3');
  assert.equal((await pool.query(approve)).rows[0].outcome, 'paused');
  assert.equal((await pool.query(read)).rows[0].revision, 2);
});
