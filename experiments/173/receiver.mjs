import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, copyFileSync, unlinkSync, renameSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { cluster } from '../8/cluster.mjs';
import { local } from '../64/local.mjs';
import { until } from '../74/events.mjs';
import { inject, configure } from '../142/fixture.mjs';
import { install } from '../170/install.mjs';
import { plan } from '../170/check.mjs';
import { receiver } from '../170/gate.mjs';

export async function minutes(inspect) {
  await cluster(
    async (lab) => {
      const { pool, home } = lab;
      const { worker, fixture, control } = await local(lab, 'tasks');
      const path = home + '/team/';
      const read = (file) => readFileSync(file, 'utf8');
      writeFileSync(path + 'fixture.mjs', inject(read(path + 'fixture.mjs')));
      writeFileSync(path + 'api.mjs', configure(read(path + 'api.mjs')));
      copyFileSync('team/write-control.sql', path + 'write-control.sql');
      install(home);
      await pool.query(read('experiments/173/window.sql'));
      const node = path + 'nodes/Team.node.js';
      const code = read(node);
      const original = "pool.query('select record_bot_sample() as recorded')";
      assert.equal(code.split(original).length, 2);
      assert.equal(code.split('const { pool } = require(').length, 2);
      writeFileSync(
        node,
        code
          .replace('const { pool } = require(', 'const { pool,runtime } = require(')
          .replace(
            original,
            () => "pool.query('select record_cost_sample($1) as recorded',[runtime()])",
          ),
      );
      const file = home + '/credit.json';
      function renew() {
        writeFileSync(file + '.tmp', JSON.stringify(plan(Date.now())));
        renameSync(file + '.tmp', file);
      }
      renew();
      const observe = await inspect?.(lab);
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
        await until('socket', async () => (await control()).connections > 0, 95000);
        async function minute(n, expected) {
          await until(
            'scheduled sample ' + n,
            async () => {
              const r = await pool.query(
                `select 1 from joint_observation where receiver='collecting' and outcome='ready' and timely and run_samples=$1 and (select count(*) from bot_sample)=$1`,
                [n],
              );
              return r.rowCount === 1;
            },
            95000,
          );
          // Check the journal before performing a separate fresh gate check.
          const journal = JSON.parse(read(home + '/runtime-state.json'));
          assert.equal(journal.plan !== null, expected > 0);
          assert(journal.last > 0);
          const current = receiver(home)();
          assert.equal(current, journal.plan);
          const { rows } = await pool.query(
            'select service_samples::int,cost_samples::int,common_seconds::int,sampled_24h from cost_observation($1)',
            [current],
          );
          assert.deepEqual(rows, [
            { service_samples: n, cost_samples: expected, common_seconds: 0, sampled_24h: false },
          ]);
          const {
            rows: [r],
          } = await pool.query(
            'select observed,cost_plan is not null as valid from bot_sample order by seq desc limit 1',
          );
          assert.equal(r.valid, expected > 0);
          observe?.(expected);
          console.log('service', n, 'cost', expected, 'common seconds 0');
          return r.observed;
        }
        const first = await minute(1, 1);
        unlinkSync(file);
        const second = await minute(2, 0);
        await delay(30);
        renew();
        const third = await minute(3, 1);
        const r = await control();
        assert.deepEqual([r.acks, r.count, r.writes, r.taskWrites], [0, 0, 0, 0]);
        assert.equal(
          (await pool.query('select 1 from bot_write_control where paused and revision=1'))
            .rowCount,
          1,
        );
        console.log('intervals ms', second - first, third - second, 'posts 0 writes 0 paused 1');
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
}
if (import.meta.main) await minutes();
