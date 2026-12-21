import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { cluster, available } from '../experiments/8/cluster.mjs';
import { empty, counts, start } from '../experiments/206/cursor.mjs';
import { arm, collect, submit } from '../experiments/217/check.mjs';
import { schema } from '../experiments/219/control.mjs';
import { expiry, pulse } from '../experiments/221/expiry.mjs';

function scenario(name, work) {
  test(name, { skip: !available }, () =>
    cluster(async (lab) => {
      const db = lab.pool;
      await db.query(schema() + expiry);
      assert.equal(await arm(db, 'first'), true);
      await work(db, lab);
    }, empty),
  );
}

scenario('첫 신호가 오지 않거나 늦으면 수집하지 않는다', async (db) => {
  await assert.rejects(start(db), /collection paused/);
  await db.query("update lab217.slot set since=clock_timestamp()-interval '3 seconds'");
  assert.equal(await pulse(db, 'first'), false);
  await assert.rejects(start(db), /collection paused/);
});
scenario('감시 신호는 새 허용에 상속되지 않고 원래 기한도 연장하지 않는다', async (db) => {
  assert.equal(await pulse(db, 'first'), true);
  await collect(db);
  assert.equal(await arm(db, 'second'), true);
  assert.equal(await pulse(db, 'first'), false);
  await assert.rejects(start(db), /collection paused/);
  assert.equal(await pulse(db, 'second'), true);
  assert.deepEqual(await counts(db), [120, 0]);
  const ticket = await start(db);
  await db.query('update lab217.slot set deadline=clock_timestamp()');
  assert.equal(await pulse(db, 'second'), false);
  assert.equal((await submit(db, ticket, 1)).outcome, 'paused');
});
scenario('감시 갱신이 잠금을 기다리다 만료되면 수집도 재개하지 못한다', async (db) => {
  assert.equal(await pulse(db, 'first'), true);
  const ticket = await start(db);
  const lock = await db.connect(),
    sender = await db.connect();
  try {
    await lock.query('begin');
    await lock.query('select 1 from lab217.slot for update');
    const pending = pulse(sender, 'first');
    let waiting = false;
    for (let i = 0; i < 100 && !waiting; i++) {
      waiting = (
        await lock.query('select pg_backend_pid()=any(pg_blocking_pids($1)) as held', [
          sender.processID,
        ])
      ).rows[0].held;
      if (!waiting) await delay(10);
    }
    await lock.query('select pg_sleep(3.05)');
    await lock.query('commit');
    assert.equal(await pending, false);
    assert.equal(waiting, true);
    assert.equal((await submit(db, ticket, 1)).outcome, 'paused');
    assert.equal(await arm(db, 'first'), false);
  } finally {
    lock.release(true);
    sender.release(true);
  }
});
scenario('DB 재시작 후 이전 신호로 저장된 인용을 복구할 수 없다', async (db, lab) => {
  assert.equal(await pulse(db, 'first'), true);
  await collect(db);
  db = await lab.restart();
  assert.equal(await pulse(db, 'first'), false);
  assert.deepEqual(await counts(db), [120, 0]);
});
scenario('감시 역할만 신호를 보낼 수 있고 허용과 기한을 바꿀 수 없다', async (db) => {
  const c = await db.connect();
  try {
    for (const role of ['collector', 'workflow', 'monitor219']) {
      await c.query('set role ' + role);
      if (role === 'monitor219') assert.equal(await pulse(c, 'first'), true);
      else await assert.rejects(pulse(c, 'first'), { code: '42501' });
      await assert.rejects(c.query("update lab217.slot set last_seen=now(),deadline='infinity'"), {
        code: '42501',
      });
      await assert.rejects(arm(c, 'other'), { code: '42501' });
      await c.query('reset role');
    }
  } finally {
    c.release(true);
  }
});
