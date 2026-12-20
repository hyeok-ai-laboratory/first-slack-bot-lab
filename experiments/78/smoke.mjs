import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { observe } from '../60/setup.mjs';
import { local } from '../64/local.mjs';
import { mentions, until } from '../74/events.mjs';
import { importFlow } from '../support/n8n.mjs';
import flow from '../../workflows/service-observation.json' with { type: 'json' };
import { checkWindow } from './check.mjs';

await observe(
  async (lab) => {
    const { pool } = lab;
    await pool.query(`drop table lab60.socket;
 create view lab60.socket as select * from public.socket_health;
 alter table lab26.pulse add column scheduled boolean not null default (session_user='workflow');`);
    const { worker, fixture, control, publish } = await local(lab, 'tasks');
    const id = 'ReceiverMonitor78';
    await importFlow(lab, flow, id);
    publish(id);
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
      const status = async () => (await pool.query(flow.nodes[1].parameters.query)).rows[0];
      const samples = async () =>
        (
          await pool.query(
            `select p.observed,p.scheduled,s.generation,s.connected,s.posts,s.writes from lab26.pulse p left join lab60.sample s using(seq) order by p.seq`,
          )
        ).rows;
      async function next(count, state, writes, clean) {
        await until(
          'scheduled observation ' + count,
          async () => (await samples()).length >= count,
          95000,
        );
        const rows = await samples();
        assert.equal(rows.length, count);
        const row = rows.at(-1);
        assert.equal(row.writes, writes);
        const r = await status();
        assert.deepEqual(
          [r.service_state, r.pending_writes, r.clean_samples],
          [state, writes, clean],
        );
        console.log('scheduled', count, 'writes', writes, state, 'clean', clean);
        return rows;
      }
      await next(1, 'collecting', 0, 1);
      await ask('5분뒤 알림줘', /개인 알림/);
      assert.equal((await pool.query('select 1 from reservations')).rowCount, 0);
      const root = await ask('업무 등록 가상점검', /신규 → 대기/);
      await ask('승인', /반영 여부 미확인/, root, true);
      await next(2, 'unconfirmed', 1, 0);
      await control({ fault: null });
      await ask('결과', /재조회 확인.*대기/, root);
      await ask('승인', /재조회 확인.*대기/, root);
      const restored = await status();
      assert.deepEqual([restored.service_state, restored.pending_writes], ['unconfirmed', 0]);
      const rows = await next(3, 'collecting', 0, 1);
      checkWindow(rows);
      const final = await control();
      assert.deepEqual(
        [final.taskWrites, final.writes, final.count, final.connected],
        [1, 0, 5, 1],
      );
      console.log(
        'intervals ms',
        rows.slice(1).map((r, i) => r.observed - rows[i].observed),
        'task writes 1, responses 5',
      );
    } finally {
      try {
        if (stop) await stop();
      } finally {
        await stopFixture();
      }
    }
  },
  readFileSync('team/schema.sql', 'utf8'),
);
