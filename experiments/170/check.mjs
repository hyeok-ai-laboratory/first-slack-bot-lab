import assert from 'node:assert/strict';
import { writeFileSync, readFileSync, renameSync, unlinkSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { sample } from '../163/sample.mjs';
import { until } from '../74/events.mjs';

export function plan(now) {
  const d = sample();
  const at = (ms) => new Date(now + ms).toISOString();
  d.checkedAt = at(-3);
  d.start = at(-2);
  d.observe = at(-1);
  d.stop = at(86400000);
  d.end = at(86500000);
  d.validUntil = at(87000000);
  d.expiresAt = at(88000000);
  const month = at(9 * 3600000);
  const last = at(9 * 3600000 + 86500000 - 1);
  const row = d.monthly['2030-12'];
  d.monthly = {
    [at(9 * 3600000 - 2).slice(0, 7)]: row,
    [month.slice(0, 7)]: row,
    [last.slice(0, 7)]: row,
  };
  return d;
}
export async function check({ home, pool, control, send, receipt }) {
  const path = home + '/credit.json';
  function change(d) {
    writeFileSync(path + '.tmp', JSON.stringify(d));
    renameSync(path + '.tmp', path);
  }
  const state = () => JSON.parse(readFileSync(home + '/runtime-state.json', 'utf8'));
  async function ask(cmd, pattern, thread) {
    const from = (await control()).count;
    const ts = await send(cmd, thread);
    await receipt(ts);
    const r = await control({ from });
    assert.equal(r.posts.length, 1);
    assert.equal(r.posts[0].thread_ts, thread ?? ts);
    assert.equal(r.posts[0].channel, 'CLABONLY');
    assert.match(r.posts[0].text, pattern);
    return ts;
  }
  async function blocked(cmd, thread, stamp) {
    const before = await control();
    const ts = await send(cmd, thread, stamp);
    await until(
      'suppressed',
      async () =>
        (
          await pool.query(
            'select 1 from inbox where event_ts=$1 and suppressed_at is not null and sent is null and sending is null',
            [ts],
          )
        ).rowCount === 1,
    );
    const r = await control();
    assert.deepEqual(
      [r.count, r.writes, r.taskWrites],
      [before.count, before.writes, before.taskWrites],
    );
  }
  assert.equal((await pool.query('select switch_approvals(1,false) as s')).rows[0].s, 'enabled 2');
  const first = plan(Date.now());
  change(first);
  const root = await ask('회의록 반영해줘', /대기 → 진행/);
  const delayed = (Date.now() / 1000).toFixed(3) + '987';
  const over = structuredClone(first);
  Object.values(over.monthly)[0].existingKrw++;
  change(over);
  await blocked('승인', root);
  assert.equal(state().plan, null);
  change(first);
  await blocked('회의록 근거 A');
  unlinkSync(path);
  await blocked('승인', root);
  console.log('over limit, stale restore, missing file: 3 suppressed, 0 writes');
  await delay(20);
  change(plan(Date.now()));
  await blocked('승인', root, delayed);
  assert(state().plan);
  writeFileSync(home + '/lose-post', '{}');
  await blocked('회의록 근거 A');
  assert.equal(state().plan, null);
  await delay(20);
  change(plan(Date.now()));
  const pending = await ask('회의록 반영해줘', /대기 → 진행/);
  writeFileSync(home + '/lose-write', '{}');
  await blocked('승인', pending);
  assert.equal(state().plan, null);
  assert.equal(
    (await pool.query('select state from proposal where thread=$1', [pending])).rows[0].state,
    'pending',
  );
  console.log('after source read and before write: both suppressed, 0 claims');
  await delay(20);
  change(plan(Date.now()));
  const fresh = await ask('회의록 반영해줘', /대기 → 진행/);
  await ask('승인', /재조회 확인/, fresh);
  await ask('결과', /재조회 확인/, fresh);
  const r = await control();
  assert.deepEqual([r.acks, r.count, r.writes, r.taskWrites], [22, 5, 1, 0]);
  assert.equal(
    (await pool.query('select 1 from inbox where suppressed_at is not null')).rowCount,
    6,
  );
  console.log('delayed approval blocked, new approval and readback: 22 acks, 5 posts, 1 write');
}
