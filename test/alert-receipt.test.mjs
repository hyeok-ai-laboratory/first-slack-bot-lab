import test from 'node:test';
import assert from 'node:assert/strict';
import { available } from '../experiments/8/cluster.mjs';
import { fixtures } from '../experiments/10/mention.mjs';
import { alerts, deliver } from '../experiments/56/delivery.mjs';
import flow from '../workflows/alert-receipt.json' with { type: 'json' };

const { channel } = fixtures();
const [, rules, queue, post] = flow.nodes;
const received = { ok: true, channel: channel.id, ts: '1700000000.000001' };
const stop = "update lab14.incident set ended_at='2030-01-01 09:00+09'";
async function pending(db) {
  const {
    rows: [tick],
  } = await db.query(rules.parameters.query);
  assert.equal(tick.ai_state, 'waiting');
  return (await db.query(queue.parameters.query)).rows.map((x) => x.id);
}
const lookup = async (db, kind) =>
  (
    await db.query('select id from lab56.outbox where kind=$1 order by occurrence desc limit 1', [
      kind,
    ])
  ).rows[0].id;
const blocked = () => assert.fail('unexpected delivery');

test('수동 실행, 번호 한 개, 주입 전 빈 주소와 자동 재시도 금지', () => {
  assert.equal(flow.active, false);
  assert.equal(post.parameters.url, '');
  assert.equal(post.parameters.jsonBody, '={{ { id: $json.id } }}');
  assert.equal(post.retryOnFail, false);
  assert.equal(post.parameters.options.redirect.redirect.followRedirects, false);
});

test('무료 대기 중 상태와 발송 권한 변경, 수신 확인 유실 뒤 복구 억제', { skip: !available }, () =>
  alerts(async ({ pool, restart }) => {
    const c = await pool.connect();
    try {
      await c.query('set role workflow');
      assert.equal((await pending(c)).length, 2);
      for (const sql of [
        'select * from lab56.outbox',
        'select * from lab34.claim()',
        "update lab56.outbox set receipt='x'",
      ])
        await assert.rejects(c.query(sql), { code: '42501' });
    } finally {
      c.release(true);
    }
    const reminder = await lookup(pool, 'reminder');
    const urgent = await lookup(pool, 'urgent');
    for (const patch of [
      { id: 'other' },
      { context_team_id: 'other' },
      { is_member: false },
      { is_private: false },
      { is_shared: true },
      { pending_shared: ['other'] },
    ])
      assert.equal(await deliver(pool, urgent, { ...channel, ...patch }, blocked), 'blocked');
    await pool.query("update lab14.task set state='done' where id='due'");
    assert.equal(await deliver(pool, reminder, channel, blocked), 'blocked');
    let calls = 0;
    await assert.rejects(
      deliver(pool, urgent, channel, async () => {
        calls++;
        throw Error('lost');
      }),
      /lost/,
    );
    const db = await restart();
    await db.query(stop);
    assert.deepEqual(await pending(db), []);
    const recovery = await lookup(db, 'recovery');
    for (const id of [urgent, recovery])
      assert.equal(await deliver(db, id, channel, blocked), 'blocked');
    assert.equal(calls, 1);
    assert.equal(
      (await db.query("select 1 from lab14.candidate where kind='recovery'")).rowCount,
      1,
    );
    assert.equal(
      (await db.query('select 1 from lab56.outbox where attempted and receipt is null')).rowCount,
      1,
    );
  }),
);

test(
  '동시 알림과 재시작 후 같은 장애의 복구는 한 번만, 새 발생에 이전 수신 확인을 쓰지 않는다',
  { skip: !available },
  () =>
    alerts(async ({ pool, restart }) => {
      await pending(pool);
      const urgent = await lookup(pool, 'urgent');
      let calls = 0;
      const send = async (payload) => {
        assert.equal(payload.channel, channel.id);
        calls++;
        return { ...received, ts: '1700000000.00000' + calls };
      };
      async function race(db, id) {
        const outcomes = await Promise.all(
          Array.from({ length: 6 }, () => deliver(db, id, channel, send)),
        );
        assert.equal(outcomes.filter((x) => x === 'confirmed').length, 1);
      }
      await race(pool, urgent);
      const db = await restart();
      await db.query(stop);
      await pending(db);
      await race(db, await lookup(db, 'recovery'));
      assert.equal(calls, 2);
      await db.query("update lab14.incident set started_at='2030-01-01 09:00+09',ended_at=null");
      await pending(db);
      const next = await lookup(db, 'urgent');
      assert.notEqual(next, urgent);
      assert.equal(
        await deliver(db, next, channel, async () => ({ ...received, channel: 'OTHER' })),
        'unknown',
      );
      await db.query(stop);
      await pending(db);
      assert.equal(await deliver(db, await lookup(db, 'recovery'), channel, blocked), 'blocked');
      assert.equal(
        (await db.query('select 1 from lab56.outbox where receipt is not null')).rowCount,
        2,
      );
    }),
);

test('긴급 후보만 만들고 이미 복구됐다면 두 메시지 모두 생략한다', { skip: !available }, () =>
  alerts(async ({ pool }) => {
    await pending(pool);
    const id = await lookup(pool, 'urgent');
    await pool.query(stop);
    assert.equal(await deliver(pool, id, channel, blocked), 'blocked');
    assert.deepEqual(await pending(pool), [await lookup(pool, 'reminder')]);
    assert.equal(await deliver(pool, await lookup(pool, 'recovery'), channel, blocked), 'blocked');
  }),
);
