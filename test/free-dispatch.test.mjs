import test from 'node:test';
import assert from 'node:assert/strict';
import { available, cluster } from '../experiments/8/cluster.mjs';
import { advance, claim } from '../experiments/34/setup.mjs';
import { publish } from '../experiments/191/plan.mjs';
import { empty } from '../experiments/206/cursor.mjs';
import { build, dispatch } from '../experiments/227/flow.mjs';
import { setup } from '../experiments/227/fixture.mjs';

const send = (db, id = 1) =>
  db.query('select ticket from lab34.dispatch($1)', [id]).then((res) => res.rowCount);
function scenario(label, work) {
  test(label, { skip: !available }, () =>
    cluster(async (lab) => {
      const db = lab.pool;
      const fixture = await setup(db);
      await db.query(dispatch);
      assert.deepEqual((await db.query(claim)).rows, [{ ticket: 1 }]);
      await work({ db, lab, ...fixture });
    }, empty),
  );
}
test('최종 검사에서 출력이 없으면 HTTP 노드를 실행할 경로가 없다', () => {
  const f = build(30001);
  const route = (id) =>
    f.connections[f.nodes.find((n) => n.id === id).name].main[0].map((x) => x.node);
  assert.deepEqual(route('claim'), [f.nodes.find((n) => n.id === 'dispatch').name]);
  assert.deepEqual(route('dispatch'), [f.nodes.find((n) => n.id === 'quota').name]);
  assert.throws(() => build('30001'));
});
scenario(
  '대상 교체 직후 이전 번호를 폐기하고 새 한도에서만 다음 번호를 발급한다',
  async ({ db, bind }) => {
    const next = await bind('B');
    assert.equal(await send(db), 0);
    assert.equal((await db.query(claim)).rowCount, 0);
    assert(await next.renew());
    assert.deepEqual((await db.query(claim)).rows, [{ ticket: 2 }]);
    assert.equal(await send(db), 0);
    assert.equal(await send(db, 2), 1);
  },
);
scenario('전달 직전 비용 중단을 기록하면 이전 허용으로 전송하지 않는다', async ({ db }) => {
  await publish(db, '');
  assert.equal(await send(db), 0);
});
scenario('무료 허용의 실제 시한이 지나면 미전송 상태에서 중단한다', async ({ db }) => {
  await db.query('update lab34.job set pending_until=clock_timestamp()');
  assert.equal(await send(db), 0);
});
scenario('가상 시각도 무료 허용 구간에 있어야 한다', async ({ db }) => {
  await db.query("update lab14.scenario set observed_at=observed_at+interval '10 minutes'");
  assert.equal(await send(db), 0);
});
scenario(
  '동일 번호 여섯 건 중 한 건만 전달하고 응답 유실과 재시작 후에도 재발송하지 않는다',
  async ({ db, lab }) => {
    assert.equal(
      (await Promise.all(Array.from({ length: 6 }, () => send(db)))).reduce((a, b) => a + b),
      1,
    );
    db = await lab.restart();
    assert.equal(await send(db), 0);
    assert.equal((await db.query(claim)).rowCount, 0);
    assert.deepEqual((await db.query('select state,ticket from lab34.job')).rows, [
      { state: 'in_flight', ticket: 1 },
    ]);
  },
);
scenario('발급 직후 DB가 재시작되면 기존 번호로 전달할 수 없다', async ({ lab }) => {
  assert.equal(await send(await lab.restart()), 0);
});
scenario(
  '전달 전 성공 처리를 거부하고 429 대기와 새 무료 한도 확인을 구분한다',
  async ({ db, first }) => {
    const c = await db.connect();
    try {
      await c.query('set role retry_worker');
      await assert.rejects(c.query('select lab34.previous_finish(1,200,0)'), { code: '42501' });
      await assert.rejects(c.query('update lab34.job set sent=true'), { code: '42501' });
      assert.equal((await c.query('select lab34.finish(1,200,0) as state')).rows[0].state, null);
      assert.equal(await send(c), 1);
      assert.equal(
        (await c.query('select lab34.finish(1,429,60) as state')).rows[0].state,
        'waiting',
      );
    } finally {
      c.release(true);
    }
    assert.equal(await first.renew(), false);
    await db.query(advance);
    assert.equal((await db.query(claim)).rowCount, 0);
    assert(await first.renew());
    assert.equal((await db.query(claim)).rowCount, 1);
    assert.equal(await send(db, 2), 1);
  },
);
scenario('작업 잠금을 기다리는 동안 감시가 끊기면 전달을 거절한다', async ({ db }) => {
  const lock = await db.connect(),
    waiter = await db.connect();
  try {
    await lock.query('begin');
    await lock.query('select 1 from lab34.job for update');
    const pending = send(waiter);
    let blocked = false;
    for (let i = 0; i < 100 && !blocked; i++) {
      blocked = (
        await lock.query('select pg_backend_pid()=any(pg_blocking_pids($1)) as ok', [
          waiter.processID,
        ])
      ).rows[0].ok;
      if (!blocked) await lock.query('select pg_sleep(0.01)');
    }
    await lock.query('select pg_sleep(3.05)');
    await lock.query('commit');
    assert.equal(await pending, 0);
    assert(blocked);
  } finally {
    lock.release(true);
    waiter.release(true);
  }
});
scenario('정상 응답은 한 건만 완료하고 중복 응답과 재수집을 거부한다', async ({ db, first }) => {
  assert.equal(await send(db), 1);
  const finish = 'select lab34.finish(1,200,0) as state';
  assert.equal((await db.query(finish)).rows[0].state, 'done');
  assert.equal((await db.query(finish)).rows[0].state, null);
  assert.equal(await first.renew(), false);
  assert.equal((await db.query(claim)).rowCount, 0);
});
