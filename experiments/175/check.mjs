import assert from 'node:assert/strict';
import { writeFileSync, renameSync, unlinkSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { plan } from '../170/check.mjs';
import { until } from '../74/events.mjs';

export async function check({ home, pool, control, send, receipt }) {
  const file = home + '/credit.json';
  function renew() {
    writeFileSync(file + '.tmp', JSON.stringify(plan(Date.now())));
    renameSync(file + '.tmp', file);
  }
  const expected = [];
  async function ask(cmd, pattern) {
    const ts = await send(cmd);
    await receipt(ts);
    const {
      rows: [{ reply }],
    } = await pool.query('select reply from inbox where event_ts=$1', [ts]);
    assert.match(reply, pattern);
    expected.push([ts, reply]);
    return ts;
  }
  async function notice(intent, suppressed = false) {
    await until(intent, async () => {
      const r = await pool.query(
        `select 1 from inbox where intent=$1 and sending is null and not legacy_hold
   and (suppressed_at is not null)=$2 and receipt_verified<>$2 and (sent is null)=$2`,
        [intent, suppressed],
      );
      return r.rowCount === 1;
    });
  }
  renew();
  await ask('회의록 수집', /수집 완료/);
  const on = await ask('회의록 장애 알림 켜기', /장애와 복구/);
  await ask('3초 뒤 개인확인 알림줘', /개인 알림은 테스트에서 사용할 수 없습니다/);
  await ask('5초 뒤 채널에 이전점검 알림줘', /알림 등록 완료.*채널/s);
  unlinkSync(file);
  await control({ fault: 'offline' });
  // Force the same database transition as a failed scheduled collection.
  // The next failure below goes through n8n's normal collection path.
  await pool.query("update note_sync set outcome='unavailable' where outcome='ready'");
  await notice('urgent', true);
  await notice('notify', true);
  assert.equal((await control()).count, expected.length);
  console.log('without plan: 1 urgent and 1 reminder suppressed');
  await delay(30);
  renew();
  await control({ fault: null });
  await ask('회의록 수집', /수집 완료/);
  assert.equal((await pool.query("select 1 from inbox where intent='recovery'")).rowCount, 0);
  await control({ fault: 'offline' });
  await ask('회의록 수집', /미확인/);
  await notice('urgent');
  await control({ fault: null });
  await ask('회의록 수집', /수집 완료/);
  await notice('recovery');
  await ask('3초 뒤 채널에 새점검 알림줘', /알림 등록 완료.*채널/s);
  await notice('notify');
  await ask('회의록 장애 알림 끄기', /껐습니다/);
  const r = await control({ from: 0 });
  validate(r, expected, on);
  assert.equal(
    (await pool.query('select 1 from bot_write_control where paused and revision=1')).rowCount,
    1,
  );
  assert.equal(
    (await pool.query("select 1 from reservations where audience='personal'")).rowCount,
    0,
  );
  assert.equal(
    (await pool.query('select 1 from inbox where suppressed_at is not null')).rowCount,
    2,
  );
  assert.equal((await pool.query('select 1 from bot_now where posts=0 and writes=0')).rowCount, 1);
  console.log(
    'acks',
    r.acks,
    'replies',
    expected.length,
    'new reminder 1 urgent 1 recovery 1 personal 0 writes 0',
  );
}

export function validate(r, expected, on) {
  assert.deepEqual(
    [r.acks, r.count, r.writes, r.taskWrites],
    [2 * expected.length, expected.length + 3, 0, 0],
  );
  assert.equal(r.posts.length, r.count);
  assert(r.posts.every((p) => p.channel === 'CLABONLY'));
  assert.deepEqual(
    r.posts.filter((p) => !/^(긴급 ·|복구 ·|⏰ )/.test(p.text)).map((p) => [p.thread_ts, p.text]),
    expected,
  );
  assert.deepEqual(
    r.posts
      .filter((p) => /^(긴급|복구) ·/.test(p.text))
      .map((p) => [p.thread_ts, p.text.slice(0, 2)]),
    [
      [on, '긴급'],
      [on, '복구'],
    ],
  );
  const [reminder] = r.posts.filter((p) => !p.thread_ts);
  assert.match(reminder.text, /^⏰ 알림 .*새점검/);
}
