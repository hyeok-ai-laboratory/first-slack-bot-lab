import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, unlinkSync, renameSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { plan } from '../170/check.mjs';
import { watch } from './watch.mjs';
import { until } from '../74/events.mjs';

export async function check({ home, pool, control, begin, end, targetLab, quota }) {
  const file = home + '/credit.json';
  const state = () => JSON.parse(readFileSync(home + '/runtime-state.json', 'utf8'));
  const change = (d) => {
    writeFileSync(file + '.tmp', JSON.stringify(d));
    renameSync(file + '.tmp', file);
    targetLab?.prepare(d);
  };
  const nextPlan = () => {
    const data = plan(Date.now());
    if (quota) data.llm = 'free-only';
    return data;
  };
  const raw = () => readFileSync(file, 'utf8');
  const original = nextPlan();
  change(original);
  await quota?.begin(raw());
  await begin();
  const {
    rows: [active],
  } = await pool.query('select switch_approvals(1,false) as s');
  assert.equal(active.s, 'enabled 2');
  const snapshot = async () => {
    const r = await control({ from: 0 });
    assert(r.posts.every((p) => p.channel === 'CLABONLY'));
    return [r.connected, r.acks, r.count, r.writes, r.taskWrites];
  };
  const count = async () => (await control()).connections;
  let n = 0,
    extra = 0;
  async function ask(cmd, pattern, thread) {
    const ts = (Date.now() / 1000).toFixed(3) + String(++n).padStart(3, '0');
    const e = { cmd, thread, ts, id: 'Idle' + n, i: 0 };
    await control({ events: [e, e] });
    await until(
      'receipt ' + n,
      async () =>
        (
          await pool.query(
            'select 1 from inbox where event_ts=$1 and sent is not null and receipt_verified',
            [ts],
          )
        ).rowCount === 1,
    );
    const r = await control({ from: n - 1 });
    assert.equal(r.acks, n * 2 + extra);
    assert.equal(r.posts.length, 1);
    assert.equal(r.posts[0].thread_ts, thread ?? ts);
    assert.match(r.posts[0].text, pattern);
    return ts;
  }
  const thread = await ask('회의록 반영해줘', /대기 → 진행/);
  assert.deepEqual(await snapshot(), [1, 2, 1, 0, 0]);
  const old = state().plan;
  assert(old);
  const connections = await count();
  const pause = async () =>
    (await pool.query('select switch_approvals(2,true) as s')).rows[0].s === 'paused 3';
  const idle = watch(home, old, {
    current: targetLab?.current,
    stop: async () => {
      const [code, signal] = await end();
      return code === 0 || signal === 'SIGTERM';
    },
    pause: quota ? () => quota.stop(pause) : pause,
  });
  assert.equal(idle.poll(), undefined);
  if (targetLab) {
    extra = await targetLab.change(thread);
    assert.equal(await idle.poll(), true);
  } else {
    const waiting = idle.wait();
    unlinkSync(file);
    assert.equal(await waiting, true);
  }
  assert.equal(state().plan, null);
  assert(state().blocked > 0);
  await until('disconnected', async () => (await control()).connected === 0);
  assert.deepEqual(await snapshot(), [0, 2 + extra, 1, 0, 0]);
  assert.equal(
    (await pool.query('select 1 from bot_write_control where paused and revision=3')).rowCount,
    1,
  );
  await quota?.stopped(raw());
  targetLab?.restore();
  console.log('worker exited, 0 sockets, 0 writes, paused 3, acks', 2 + extra);
  change(original);
  assert.equal(await begin(), false);
  assert.equal(await count(), connections);
  assert.deepEqual(await snapshot(), [0, 2 + extra, 1, 0, 0]);
  await delay(25);
  change(nextPlan());
  assert.equal(await begin(), true);
  assert.notEqual(state().plan, old);
  assert.equal(
    (await pool.query('select 1 from bot_write_control where paused and revision=3')).rowCount,
    1,
  );
  await ask('승인', /승인 중지/, thread);
  await ask('회의록 근거 A', /A/);
  assert.deepEqual(await snapshot(), [1, 6 + extra, 3, 0, 0]);
  assert.equal(await count(), connections + 1);
  await quota?.restart(raw());
  console.log(
    'old plan denied, new plan read only: 1 socket, 3 replies, 0 writes, acks',
    6 + extra,
  );
}
