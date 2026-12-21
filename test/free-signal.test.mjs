import test from 'node:test';
import assert from 'node:assert/strict';
import { cluster, available } from '../experiments/8/cluster.mjs';
import { claim } from '../experiments/34/setup.mjs';
import { plan } from '../experiments/170/check.mjs';
import { stamp } from '../experiments/181/binding.mjs';
import { publish } from '../experiments/191/plan.mjs';
import { empty } from '../experiments/206/cursor.mjs';
import { arm } from '../experiments/217/check.mjs';
import { pulse } from '../experiments/221/expiry.mjs';
import { install, guard, confirm } from '../experiments/223/quota.mjs';

function scenario(label, work) {
  test(label, { skip: !available }, () =>
    cluster(async (lab) => {
      const db = lab.pool;
      await db.query(install() + guard);
      const raw = JSON.stringify({ ...plan(Date.now()), llm: 'free-only' });
      const key = async (target) => {
        const pin = JSON.stringify([stamp(raw), stamp(target)]);
        assert.equal(await arm(db, stamp(pin)), true);
        assert.equal(await pulse(db, stamp(pin)), true);
        return pin;
      };
      const a = await key('A');
      assert.equal(await confirm(db, raw, a), true);
      await work({ db, lab, key, a, raw });
    }, empty),
  );
}
scenario(
  '대상만 바뀌어도 이전 한도는 무효이고 여섯 동시 요청에서 새 한도 하나만 소비한다',
  async ({ db, key, raw }) => {
    const b = await key('B');
    assert.equal((await db.query(claim)).rowCount, 0);
    assert.equal(await confirm(db, raw, b), true);
    const results = await Promise.all(Array.from({ length: 6 }, () => db.query(claim)));
    assert.deepEqual(
      results.flatMap((r) => r.rows),
      [{ ticket: 1 }],
    );
  },
);
scenario(
  '다른 비용 계획이나 감시와 연결되지 않은 확인으로 발급하지 않는다',
  async ({ db, a, raw }) => {
    await publish(db, raw, true);
    assert.equal((await db.query(claim)).rowCount, 0);
    assert.equal(await confirm(db, raw + ' ', a), false);
    assert.equal((await db.query(claim)).rowCount, 0);
  },
);
scenario('DB 재시작 뒤 남은 무료 한도를 발급하지 않는다', async ({ lab }) => {
  const restarted = await lab.restart();
  assert.equal((await restarted.query(claim)).rowCount, 0);
});
scenario('재시도 역할은 원래 함수와 갱신 및 허용 기록을 직접 쓸 수 없다', async ({ db, a }) => {
  const c = await db.connect();
  try {
    await c.query('set role retry_worker');
    await assert.rejects(c.query('select * from lab34.prior_claim()'), { code: '42501' });
    await assert.rejects(c.query('update lab34.job set permission_id=null'), { code: '42501' });
    await assert.rejects(pulse(c, stamp(a)), { code: '42501' });
    assert.equal((await c.query(claim)).rowCount, 1);
  } finally {
    c.release(true);
  }
});
scenario('비용 자료가 사라진 상태에서 확인하면 이전 한도도 남지 않는다', async ({ db, a }) => {
  assert.equal(await confirm(db, null, a), false);
  assert.equal((await db.query(claim)).rowCount, 0);
});
scenario('작업 잠금을 기다리다가 감시가 만료되면 기존 시도권을 내주지 않는다', async ({ db }) => {
  const owner = await db.connect(),
    worker = await db.connect();
  try {
    await owner.query('begin');
    await owner.query('select 1 from lab34.job for update');
    const pending = worker.query(claim);
    let waiting = false;
    for (let i = 0; i < 100 && !waiting; i++) {
      waiting = (
        await owner.query('select pg_backend_pid()=any(pg_blocking_pids($1)) as held', [
          worker.processID,
        ])
      ).rows[0].held;
      if (!waiting) await owner.query('select pg_sleep(0.01)');
    }
    await owner.query('select pg_sleep(3.05)');
    await owner.query('commit');
    assert.equal((await pending).rowCount, 0);
    assert.equal(waiting, true);
  } finally {
    owner.release(true);
    worker.release(true);
  }
});
