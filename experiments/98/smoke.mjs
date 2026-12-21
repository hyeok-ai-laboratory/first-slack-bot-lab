// Run in an isolated merge tree with the main branch's loopback harness.
import assert from 'node:assert/strict';
import { cluster } from '../8/cluster.mjs';
import { local } from '../64/local.mjs';
import { until } from '../74/events.mjs';
await cluster(
  async (lab) => {
    const { pool } = lab;
    const { fixture, worker, control } = await local(lab, 'tasks');
    const stopFixture = fixture();
    let stop;
    try {
      stop = worker();
      await until(
        'socket',
        async () =>
          (await pool.query('select 1 from socket_health where connected')).rowCount === 1,
        95000,
      );
      let n = 0;
      async function send(cmd, pattern, thread, invalid = false) {
        const ts = String(1700000500 + ++n) + '.000001';
        const event = { i: 0, id: 'Receipt' + n, cmd, ts, thread };
        await control({ events: [event, event], fault: invalid ? 'receipt' : null });
        await until('post ' + n, async () => (await control()).count === n);
        const result = await control({ from: n - 1 });
        assert.equal(result.posts.length, 1);
        const [p] = result.posts;
        assert.equal(p.channel, 'CLABONLY');
        assert.equal(p.thread_ts, thread ?? ts);
        assert.match(p.text, pattern);
        if (!invalid)
          await until(
            'verified ' + n,
            async () =>
              (
                await pool.query(
                  'select 1 from inbox where event_ts=$1 and sent is not null and receipt_verified',
                  [ts],
                )
              ).rowCount === 1,
          );
        return ts;
      }
      for (const [cmd, preview] of [
        ['회의록 반영해줘', /대기 → 진행/],
        ['업무 등록 가상점검', /신규 → 대기/],
      ]) {
        const thread = await send(cmd, preview, undefined, true);
        await send('승인', /새 멘션/, thread);
        const r = await control();
        assert.equal(r.writes + r.taskWrites, 0);
      }
      const pending = await pool.query(
        'select 1 from inbox where sending is not null and sent is null and response_ts is null and not receipt_verified',
      );
      assert.equal(pending.rowCount, 2);
      const root = await send('회의록 반영해줘', /대기 → 진행/);
      await send('승인', /재조회 확인.*진행/, root);
      const task = await send('업무 등록 가상점검', /신규 → 대기/);
      await send('승인', /재조회 확인.*대기/, task);
      await until('acks', async () => (await control()).acks === 16);
      const r = await control();
      assert.deepEqual([r.count, r.writes, r.taskWrites], [8, 1, 1]);
      console.log(
        'unverified 2, blocked approvals 2, verified changes',
        r.writes,
        r.taskWrites,
        'acks',
        r.acks,
        'posts',
        r.count,
      );
    } finally {
      try {
        if (stop) await stop();
      } finally {
        await stopFixture();
      }
    }
  },
  new URL('../../team/schema.sql', import.meta.url),
);
