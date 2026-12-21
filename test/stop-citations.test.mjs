import test from 'node:test';
import assert from 'node:assert/strict';
import { cluster, available } from '../experiments/8/cluster.mjs';
import { empty, counts, start } from '../experiments/206/cursor.mjs';
import { install } from '../experiments/213/paired.mjs';
import { arm, collect, submit, policy } from '../experiments/217/check.mjs';

function scenario(name, check) {
  test(name, { skip: !available }, () =>
    cluster(async (lab) => {
      await lab.pool.query(install() + policy);
      await check(lab.pool, lab);
    }, empty),
  );
}
scenario('허용이 없거나 같은 기록을 다시 넣어도 이전 수집을 복구하지 않는다', async (db) => {
  await assert.rejects(start(db), /collection paused/);
  assert.equal(await arm(db, 'one'), true);
  await collect(db);
  assert.deepEqual(await counts(db), [120, 120]);
  assert.equal(await arm(db, 'one'), false);
  assert.deepEqual(await counts(db), [120, 0]);
  assert.equal(await arm(db, 'two'), true);
  assert.deepEqual(await counts(db), [120, 0]);
  await collect(db, true);
  assert.deepEqual(await counts(db), [121, 119]);
});
scenario('기한이 지난 마지막 응답은 인용이 되지 않고 재허용 후에도 폐기된다', async (db) => {
  await arm(db, 'one');
  const ticket = await start(db);
  for (let i = 1; i <= 11; i++) assert.equal((await submit(db, ticket, i)).outcome, 'next');
  await db.query("update lab217.slot set deadline=clock_timestamp()-interval '1 second'");
  assert.equal((await submit(db, ticket, 12)).outcome, 'paused');
  await arm(db, 'two');
  assert.equal((await submit(db, ticket, 12)).outcome, 'superseded');
  assert.deepEqual(await counts(db), [0, 0]);
});
scenario(
  '중단 트랜잭션 뒤 대기하던 페이지와 허용 만료, 재시작 뒤의 조회를 차단한다',
  async (db, lab) => {
    await arm(db, 'one');
    const ticket = await start(db);
    const owner = await db.connect();
    const client = await db.connect();
    try {
      await owner.query('begin');
      await owner.query('select lab217.stop()');
      const pending = submit(client, ticket, 1);
      let waiting = false;
      for (let i = 0; i < 100 && !waiting; i++) {
        waiting = (
          await owner.query('select pg_backend_pid()=any(pg_blocking_pids($1)) as waiting', [
            client.processID,
          ])
        ).rows[0].waiting;
        if (!waiting) await new Promise((resolve) => setTimeout(resolve, 10));
      }
      await owner.query('commit');
      assert.equal((await pending).outcome, 'paused');
      assert.equal(waiting, true);
    } finally {
      owner.release(true);
      client.release(true);
    }
    await arm(db, 'two');
    await collect(db);
    db = await lab.restart();
    assert.deepEqual(await counts(db), [120, 0]);
    await assert.rejects(start(db), /collection paused/);
  },
);
scenario('수집과 조회 역할은 허용을 제어하거나 우회 함수를 호출하지 못한다', async (db) => {
  await arm(db, 'one');
  for (const role of ['workflow', 'collector']) {
    const c = await db.connect();
    try {
      for (const sql of [
        "select lab217.arm('x',now())",
        'select lab217.stop()',
        "update lab217.slot set deadline='infinity'",
        'select lab16.unguarded_start()',
        "select * from lab16.unguarded_receive(1,1,'{}')",
        "select * from lab50.unguarded_answer('e','c','t','u')",
        'select * from lab16.citable',
      ]) {
        await c.query('begin');
        await c.query('set local role ' + role);
        await assert.rejects(c.query(sql), { code: '42501' });
        await c.query('rollback');
      }
    } finally {
      c.release(true);
    }
  }
});
scenario('이전 트랜잭션 스냅샷과 무기한 허용은 거부한다', async (db) => {
  const {
    rows: [r],
  } = await db.query("select lab217.arm('forever','infinity') as ok");
  assert.equal(r.ok, false);
  await arm(db, 'one');
  const c = await db.connect();
  try {
    await c.query('begin isolation level repeatable read');
    await assert.rejects(start(c), /collection paused/);
  } finally {
    c.release(true);
  }
});

scenario('보관된 인용은 허용 기한이 지나면 조회할 수 없다', async (db) => {
  await arm(db, 'one');
  await collect(db);
  assert.deepEqual(await counts(db), [120, 120]);
  await db.query("update lab217.slot set deadline=clock_timestamp()-interval '1 millisecond'");
  assert.deepEqual(await counts(db), [120, 0]);
});
