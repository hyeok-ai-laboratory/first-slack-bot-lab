import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, copyFileSync } from 'node:fs';
import { cluster } from '../8/cluster.mjs';
import { local } from '../64/local.mjs';
import { mentions, until } from '../74/events.mjs';
import { operator } from '../122/transport.mjs';
import { check } from './check.mjs';

await cluster(
  async (lab) => {
    const { pool, home } = lab;
    const { worker, fixture, control } = await local(lab, 'tasks');
    const cmd = await operator(lab);
    const api = home + '/team/api.mjs';
    const code = readFileSync(api, 'utf8');
    assert.match(code, /const mock = true;/);
    writeFileSync(api, "process.env.LAB_WRITE_CONTROL='1';\n" + code);
    copyFileSync('team/write-control.sql', home + '/team/write-control.sql');
    const read = async () =>
      (
        await pool.query(`select receiver,outcome,run_samples,scheduled_at,overlap_seconds,timely,sampled_24h
 from joint_observation join bot_write_control using(scope) where singleton and revision=1 and paused`)
      ).rows[0];
    const snapshot = async (label, samples, outcome = 'ready') => {
      const row = await read();
      const line = cmd('observe 1', 4);
      check(line, row, samples, outcome);
      assert.deepEqual(await read(), row);
      console.log(label, line);
      return row.scheduled_at;
    };
    const stopFixture = fixture();
    let stop;
    try {
      await until('fixture', () =>
        control().then(
          () => true,
          () => false,
        ),
      );
      stop = worker();
      await until(
        'connected',
        async () =>
          (await pool.query('select 1 from socket_health where connected')).rowCount === 1,
        95000,
      );
      assert.equal(cmd('status'), 'paused 1');
      await until(
        'first minute',
        async () => {
          const r = await read();
          return r?.run_samples === '1' && r.outcome === 'ready' && r.receiver === 'collecting';
        },
        95000,
      );
      const first = await snapshot('first', 1);
      await until(
        'overlap',
        async () => {
          const r = await read();
          return r?.run_samples === '2' && r.outcome === 'ready' && Number(r.overlap_seconds) > 0;
        },
        95000,
      );
      const second = await snapshot('second', 2);
      const ask = mentions(pool, control);
      await control({ fault: 'source' });
      await ask('회의록 수집', /미확인/);
      assert.deepEqual(await snapshot('failed', 0, 'invalid'), second);
      await control({ fault: null });
      await ask('회의록 수집', /수집 완료/);
      assert.deepEqual(await snapshot('manual', 0), second);
      await until(
        'new scheduled run',
        async () => {
          const r = await read();
          return r?.scheduled_at > second && r.run_samples === '1' && r.outcome === 'ready';
        },
        95000,
      );
      const third = await snapshot('restarted window', 1);
      assert(first < second && second < third);
      assert.equal(cmd('status'), 'paused 1');
      const r = await control();
      assert.deepEqual([r.acks, r.count, r.writes, r.taskWrites], [4, 2, 0, 0]);
      console.log(
        'intervals ms',
        second - first,
        third - second,
        'acks 4 posts 2 writes 0 paused 1',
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
