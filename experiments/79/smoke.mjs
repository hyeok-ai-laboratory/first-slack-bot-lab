import assert from 'node:assert/strict';
import { cluster } from '../8/cluster.mjs';
import { local } from '../64/local.mjs';
import { mentions, until } from '../74/events.mjs';

await cluster(
  async (lab) => {
    const { pool } = lab;
    const { worker, fixture, control } = await local(lab, 'tasks');
    const stopFixture = fixture();
    let stop;
    try {
      stop = worker();
      await until(
        'receiver',
        async () =>
          (await pool.query('select 1 from socket_health where connected')).rowCount === 1,
        95000,
      );
      const ask = mentions(pool, control);
      const report = async () => (await pool.query('select * from bot_observation')).rows[0];
      async function next(count, state, writes, clean) {
        await until(
          'sample ' + count,
          async () => (await pool.query('select 1 from bot_sample')).rowCount >= count,
          95000,
        );
        const r = await report();
        console.log(
          'sample',
          count,
          r.state,
          'pending',
          r.pending_writes,
          'clean',
          r.clean_samples,
        );
        assert.deepEqual(
          [r.state, r.pending_writes, r.clean_samples, r.pending_posts],
          [state, String(writes), String(clean), '0'],
        );
      }
      await next(1, 'collecting', 0, 1);
      await ask('5분뒤 알림줘', /개인 알림/);
      const root = await ask('업무 등록 가상점검', /신규 → 대기/);
      await ask('승인', /반영 여부 미확인/, root, true);
      assert.equal((await report()).state, 'unconfirmed');
      await next(2, 'unconfirmed', 1, 0);
      await control({ fault: null });
      await ask('결과', /재조회 확인.*대기/, root);
      await ask('승인', /재조회 확인.*대기/, root);
      assert.equal((await report()).state, 'unconfirmed');
      const events = Array.from({ length: 6 }, (_, i) => ({
        i,
        id: 'Burst' + i,
        cmd: '회의록 반영해줘',
        ts: String(1700000060 + i) + '.000001',
      }));
      await control({ events: [...events, ...events] });
      await until(
        'six replies',
        async () =>
          (await pool.query("select 1 from inbox where intent='preview' and sent is not null"))
            .rowCount === 6,
      );
      await next(3, 'collecting', 0, 1);
      const r = await control({ from: 5 });
      assert.deepEqual([r.taskWrites, r.writes, r.count, r.connected], [1, 0, 11, 1]);
      for (const e of events)
        assert.equal(
          r.posts.filter(
            (p) =>
              p.channel === 'CLABONLY' && p.thread_ts === e.ts && p.text.includes('대기 → 진행'),
          ).length,
          1,
        );
      const rows = (await pool.query('select * from bot_sample order by seq')).rows;
      assert.deepEqual(
        rows.map((s) => s.writes),
        ['0', '1', '0'],
      );
      assert(rows.every((s) => s.link === 'connected' && s.generation === rows[0].generation));
      assert.equal((await pool.query('select 1 from reservations')).rowCount, 0);
      // Lose the ACK of an already processed event between two scheduled samples.
      await control({ events: [events[0]], loseAck: true });
      await until('disconnect', async () => (await report()).state === 'offline', 10000);
      await until(
        'generation changed',
        async () => (await report()).state === 'reconnected',
        15000,
      );
      await control({ events: [events[0]], redelivery: true });
      await until('retry acknowledged', async () => (await control()).lastAck === 'RetryBurst0');
      const replay = await control();
      assert.deepEqual([replay.count, replay.droppedAcks, replay.taskWrites], [11, 1, 1]);
      assert.equal((await pool.query('select 1 from inbox')).rowCount, 11);
      console.log('offline, reconnected, replay acknowledged, replies unchanged');
      console.log(
        'intervals ms',
        rows.slice(1).map((s, i) => s.observed - rows[i].observed),
        '6 concurrent previews, 11 replies, task writes 1',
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
