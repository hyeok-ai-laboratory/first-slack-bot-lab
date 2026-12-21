// In a disposable merge tree with main, exercise the unmodified minute timer.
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
      const sent = (intent) =>
        until(
          intent,
          async () =>
            (
              await pool.query(
                'select 1 from inbox where intent=$1 and sent is not null and receipt_verified',
                [intent],
              )
            ).rowCount === 1,
          95000,
        );
      const on = { i: 0, id: 'WatchOn', cmd: '회의록 장애 알림 켜기', ts: '1700000901.000001' };
      const off = { i: 0, id: 'WatchOff', cmd: '회의록 장애 알림 끄기', ts: '1700000902.000001' };
      await control({ events: [on, on] });
      await sent('watch_on');
      for (const [fault, intent, outcome] of [
        ['offline', 'urgent', 'unavailable'],
        [null, 'recovery', 'ready'],
      ]) {
        await control({ fault });
        await sent(intent);
        assert.equal(
          (await pool.query('select scheduled_result from note_sync')).rows[0].scheduled_result,
          outcome,
        );
        console.log('minute timer', outcome, intent, 'verified');
      }
      await control({ events: [off, off] });
      await sent('watch_off');
      const r = await control({ from: 0 });
      assert.deepEqual([r.count, r.acks, r.writes, r.taskWrites], [4, 4, 0, 0]);
      for (const [i, p] of r.posts.entries()) {
        assert.equal(p.channel, 'CLABONLY');
        assert.equal(p.thread_ts, i === 3 ? off.ts : on.ts);
        assert.match(p.text, [/^이 스레드/, /^긴급 ·/, /^복구 ·/, /껐습니다/][i]);
      }
      console.log('posts', r.count, 'acks', r.acks, 'writes', r.writes + r.taskWrites);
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
