import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, copyFileSync } from 'node:fs';
import { cluster } from '../8/cluster.mjs';
import { local } from '../64/local.mjs';
import { until } from '../74/events.mjs';
import { operator } from '../122/transport.mjs';
import { check } from '../138/check.mjs';
import { inject, configure } from './fixture.mjs';

await cluster(
  async (lab) => {
    const { pool, home } = lab;
    const { worker, fixture, control } = await local(lab, 'tasks');
    const cmd = await operator(lab);
    const api = home + '/team/api.mjs';
    const server = home + '/team/fixture.mjs';
    writeFileSync(server, inject(readFileSync(server, 'utf8')));
    writeFileSync(api, configure(readFileSync(api, 'utf8')));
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
      async function minute(after, outcome, samples, reads) {
        await until(
          'scheduled collection',
          async () => {
            const r = await read();
            return r?.receiver === 'collecting' && r.scheduled_at > after;
          },
          95000,
        );
        const time = await snapshot(outcome, samples, outcome);
        const r = await control();
        assert.deepEqual(
          [r.pageReads, r.acks, r.count, r.writes, r.taskWrites],
          [reads, 0, 0, 0, 0],
        );
        assert.equal(cmd('status'), 'paused 1');
        return time;
      }
      const first = await minute(0, 'ready', 1, 2);
      const before = await control({ fault: 'joined' });
      const denied = await minute(first, 'audience', 0, 2);
      const restored = await control({ fault: null });
      assert(restored.joinedChecks > before.joinedChecks);
      const last = await minute(denied, 'ready', 1, 4);
      assert.equal((await pool.query('select 1 from bot_sample')).rowCount, 3);
      assert.equal((await pool.query('select 1 from inbox')).rowCount, 0);
      console.log(
        'intervals ms',
        denied - first,
        last - denied,
        'joined checks',
        restored.joinedChecks,
        'page reads 2+0+2 posts 0 writes 0 paused 1',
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
