// Disposable merge tree with the main branch's #64 and #74 loopback harnesses.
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
      const read = async () =>
        (
          await pool.query(
            'select receiver,outcome,run_samples,scheduled_at,sampled_24h from joint_observation',
          )
        ).rows[0];
      await until(
        'connected',
        async () =>
          (await pool.query('select 1 from socket_health where connected')).rowCount === 1,
        95000,
      );
      const ask = mentions(pool, control);
      await until('automatic collection', async () => (await read())?.run_samples === '1', 90000);
      const first = await read();
      assert.equal((await control()).count, 0);
      await control({ fault: 'source' });
      await ask('회의록 수집', /미확인/);
      const failure = await read();
      assert.equal(failure.run_samples, '0');
      await control({ fault: null });
      await ask('회의록 수집', /수집 완료/);
      const manual = await read();
      assert.equal(manual.run_samples, '0');
      assert.deepEqual(manual.scheduled_at, first.scheduled_at);
      await until('automatic recovery', async () => (await read()).run_samples === '1', 90000);
      const next = await read();
      assert(next.scheduled_at > first.scheduled_at);
      assert.equal(next.receiver, 'collecting');
      assert.equal(next.sampled_24h, false);
      const r = await control();
      assert.deepEqual([r.acks, r.count, r.writes, r.taskWrites], [4, 2, 0, 0]);
      console.log(
        'automatic interval ms',
        next.scheduled_at - first.scheduled_at,
        'samples',
        [first, failure, manual, next].map((x) => x.run_samples),
        'receiver',
        next.receiver,
        'replies',
        r.count,
        'writes',
        r.writes,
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
