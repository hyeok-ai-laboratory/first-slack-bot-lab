import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { local } from '../64/local.mjs';
import { until } from '../74/events.mjs';

export async function receiver(lab) {
  const { pool } = lab;
  await pool.query(readFileSync(new URL('../../team/schema.sql', import.meta.url), 'utf8'));
  const { fixture, worker, control } = await local(lab, 'tasks');
  const stopFixture = fixture();
  let stop;
  try {
    stop = worker();
    await until(
      'socket',
      async () => (await pool.query('select 1 from socket_health where connected')).rowCount === 1,
      95000,
    );
    let seq = 0;
    const expected = [];
    async function ask(cmd, pattern, fault = null, thread) {
      // The calendar computes relative dates from the original Slack event time.
      const ts = (Date.now() / 1000).toFixed(3) + String(++seq).padStart(3, '0');
      const event = { i: 0, id: 'Quota' + seq, cmd, ts, thread };
      await control({ events: [event, event], fault });
      await until(
        'command ' + seq,
        async () =>
          (
            await pool.query(
              'select 1 from inbox where event_ts=$1 and sent is not null and receipt_verified',
              [ts],
            )
          ).rowCount === 1,
      );
      const {
        rows: [{ reply }],
      } = await pool.query('select reply from inbox where event_ts=$1', [ts]);
      assert.match(reply, pattern);
      expected.push([thread ?? ts, reply]);
      return ts;
    }
    const root = await ask('업무 등록 가상점검', /신규 → 대기/);
    await ask('승인', /재조회 확인.*대기/, null, root);
    await ask('업무 브리핑', /대기 1건.*가상점검/s);
    await ask('내일 오후 3시 가상회의 등록해줘', /일정 등록 완료/);
    await ask('일정 목록', /가상회의/);
    await ask('3초 뒤 개인확인 알림줘', /개인 알림은 테스트에서 사용할 수 없습니다/);
    await ask('3초 뒤 채널에 가상점검 알림줘', /알림 등록 완료.*채널/s);
    const on = await ask('회의록 장애 알림 켜기', /장애와 복구/);
    const sent = async (intent) =>
      (
        await pool.query(
          'select 1 from inbox where intent=$1 and sent is not null and receipt_verified',
          [intent],
        )
      ).rowCount === 1;
    await ask('회의록 수집', /미확인/, 'offline');
    await until('urgent', () => sent('urgent'));
    await ask('회의록 수집', /수집 완료/);
    await until('recovery', () => sent('recovery'));
    await until('notification', () => sent('notify'));
    await until('acks', async () => (await control()).acks === 2 * seq);
    const { posts, acks, taskWrites, writes } = await control({ from: 0 });
    assert.deepEqual([posts.length, acks, taskWrites, writes], [seq + 3, seq * 2, 1, 0]);
    assert.ok(posts.every((p) => p.channel === 'CLABONLY'));
    assert.deepEqual(
      posts.filter((p) => !/^(?:긴급 ·|복구 ·|⏰ )/.test(p.text)).map((p) => [p.thread_ts, p.text]),
      expected,
    );
    const alerts = posts.filter((p) => /^(긴급|복구) ·/.test(p.text));
    assert.deepEqual(
      alerts.map((p) => p.text.slice(0, 2)),
      ['긴급', '복구'],
    );
    assert.ok(alerts.every((p) => p.thread_ts === on));
    assert.equal(posts.filter((p) => !p.thread_ts && /^⏰ 알림 .*가상점검/.test(p.text)).length, 1);
    assert.equal(
      (await pool.query("select 1 from reservations where audience='personal'")).rowCount,
      0,
    );
    console.log(
      'acks',
      acks,
      'replies',
      seq,
      'channel reminder 1 urgent 1 recovery 1 personal 0 writes',
      taskWrites,
    );
  } finally {
    try {
      if (stop) await stop();
    } finally {
      await stopFixture();
    }
  }
}
