import assert from 'node:assert/strict';
import test from 'node:test';
import { available } from '../experiments/8/cluster.mjs';
import { queued, allow, advance, claim } from '../experiments/34/setup.mjs';
import flow from '../workflows/free-retry.json' with { type: 'json' };

const finish = async (pool, ticket, code, seconds) =>
  (await pool.query('select lab34.finish($1,$2,$3) as state', [ticket, code, seconds])).rows[0]
    .state;
function scenario(name, run) {
  test(name, { skip: !available }, () => queued(run));
}
test('알림을 먼저 처리하고 실제 주소, 재시도 및 리다이렉트를 설정하지 않는다', () => {
  const [start, rules, reserve, request, result] = flow.nodes;
  const next = (n) => flow.connections[n.name].main[0][0].node;
  assert.deepEqual(
    [start, rules, reserve, request].map(next),
    [rules, reserve, request, result].map((n) => n.name),
  );
  assert.equal(reserve.parameters.query, claim);
  assert.equal(request.parameters.url, '');
  assert.equal(request.retryOnFail, false);
  assert.equal(request.parameters.options.redirect.redirect.followRedirects, false);
  assert.equal(flow.active, false);
});

scenario(
  '429 후 이전 허용을 폐기하고 대기 종료와 새 무료 허용을 모두 요구한다',
  async ({ pool }) => {
    assert.equal((await pool.query(claim)).rowCount, 0);
    await pool.query(allow);
    assert.equal((await pool.query(claim)).rows[0].ticket, 1);
    assert.equal(await finish(pool, 1, 429, 60), 'waiting');
    await pool.query(advance);
    assert.equal((await pool.query(claim)).rowCount, 0);
    await pool.query(allow);
    assert.equal((await pool.query(claim)).rows[0].ticket, 2);
    assert.equal(await finish(pool, 1, 200, 0), null);
    assert.equal(await finish(pool, 2, 429, 61), 'waiting');
    await pool.query(allow);
    await pool.query(advance);
    assert.equal((await pool.query(claim)).rowCount, 0);
    await pool.query(advance);
    assert.equal((await pool.query(claim)).rows[0].ticket, 3);
    assert.equal(await finish(pool, 3, 200, 0), 'done');
    await pool.query(allow);
    assert.equal((await pool.query(claim)).rowCount, 0);
  },
);
scenario(
  '동시 요청 6개 중 하나만 허용하고 응답 유실과 DB 재시작 뒤 재시도하지 않는다',
  async ({ pool, restart }) => {
    await pool.query(allow);
    const rows = await Promise.all(Array.from({ length: 6 }, () => pool.query(claim)));
    assert.equal(
      rows.reduce((n, r) => n + r.rowCount, 0),
      1,
    );
    const db = await restart();
    await db.query(advance);
    await db.query(allow);
    assert.equal((await db.query(claim)).rowCount, 0);
    assert.equal((await db.query('select state from lab34.job')).rows[0].state, 'in_flight');
    assert.equal((await db.query('select * from lab14.tick()')).rows[0].open_tasks, 2);
  },
);
scenario(
  '허용 만료, 권한 우회 및 해석할 수 없는 대기 시간은 호출로 이어지지 않는다',
  async ({ pool }) => {
    await pool.query(allow);
    await pool.query("update lab14.scenario set observed_at=observed_at+interval '10 minutes'");
    assert.equal((await pool.query(claim)).rowCount, 0);
    const c = await pool.connect();
    try {
      await c.query('set role workflow');
      await assert.rejects(c.query(allow), { code: '42501' });
      await assert.rejects(c.query('select * from lab34.job'), { code: '42501' });
      for (const [code, seconds] of [
        [429, 0],
        [429, -1],
        [429, 86401],
        [429, null],
        [500, 60],
        [302, 10],
      ]) {
        await pool.query("update lab34.job set state='waiting', retry_at='-infinity'");
        await pool.query(allow);
        const ticket = (await c.query(claim)).rows[0].ticket;
        assert.equal(await finish(c, ticket, code, seconds), 'review');
        await pool.query(allow);
        assert.equal((await c.query(claim)).rowCount, 0);
      }
    } finally {
      c.release(true);
    }
  },
);
