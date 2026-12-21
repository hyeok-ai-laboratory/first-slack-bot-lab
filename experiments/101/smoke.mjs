import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { cluster } from '../8/cluster.mjs';
import { local } from '../64/local.mjs';
import { until } from '../74/events.mjs';
import { loseFirstUrgent } from './fault.mjs';

await cluster(
  async (lab) => {
    const { pool } = lab;
    const { fixture, worker, control } = await local(lab, 'tasks');
    const path = lab.home + '/team/fixture.mjs';
    writeFileSync(path, loseFirstUrgent(readFileSync(path, 'utf8')));
    const stopFixture = fixture();
    let stop;
    const count = async (sql) => (await pool.query('select 1 from inbox where ' + sql)).rowCount;
    const sent = async (intent) =>
      count("sent is not null and receipt_verified and intent='" + intent + "'");
    let seq = 0;
    async function send(fault, cmd = '회의록 수집') {
      const event = { i: 0, id: 'Incident' + ++seq, ts: String(1700000800 + seq) + '.000001', cmd };
      await control({ fault, events: [event, event] });
      await until(
        'command ' + seq,
        async () =>
          (
            await pool.query(
              'select 1 from inbox where event_ts=$1 and sent is not null and receipt_verified',
              [event.ts],
            )
          ).rowCount === 1,
      );
      return event;
    }
    try {
      stop = worker();
      await until(
        'socket',
        async () =>
          (await pool.query('select 1 from socket_health where connected')).rowCount === 1,
        95000,
      );
      const on = await send(null, '회의록 장애 알림 켜기');
      const request = await send('offline');
      await until('lost response', async () => (await control()).count === 3);
      const [, signal] = await stop('SIGKILL');
      stop = undefined;
      assert.equal(signal, 'SIGKILL');
      const lost =
        "intent='urgent' and sending is not null and sent is null and not receipt_verified";
      assert.equal(await count(lost), 1);
      const before = await control({ fault: null });
      console.log('lost receipt', await count(lost), 'exit', signal);
      stop = worker();
      await until(
        'new socket',
        async () => {
          const r = await control();
          return r.connections > before.connections && r.connected === 1;
        },
        95000,
      );
      await control({ events: [request, on], redelivery: true });
      await send(null);
      await until('redelivery', async () => (await control()).acks === 8);
      assert.equal(await count("intent='recovery'"), 0);
      assert.equal((await control()).count, 4);
      assert.equal((await pool.query('select outcome from note_sync')).rows[0].outcome, 'ready');
      await send('offline');
      await until('second urgent', async () => (await sent('urgent')) === 1);
      await send(null);
      await until('paired recovery', async () => (await sent('recovery')) === 1);
      const paired = await pool.query(
        `select 1 from inbox u join inbox r
 on r.id=replace(u.id,'urgent:','recovery:') and u.thread=r.thread and u.scope=r.scope
 where u.intent='urgent' and r.intent='recovery' and u.receipt_verified and r.receipt_verified
 and u.sent<=r.sent and u.thread=$1`,
        [on.ts],
      );
      assert.equal(paired.rowCount, 1);
      assert.equal(await count(lost), 1);
      assert.equal(await count("intent in ('urgent','recovery')"), 3);
      const r = await control({ from: 0 });
      assert.deepEqual([r.acks, r.count, r.writes, r.taskWrites], [12, 8, 0, 0]);
      const alerts = r.posts.filter((p) => /^(긴급|복구) ·/.test(p.text));
      assert.deepEqual(
        alerts.map((p) => p.text.slice(0, 2)),
        ['긴급', '긴급', '복구'],
      );
      assert(r.posts.every((p) => p.channel === 'CLABONLY'));
      assert(alerts.every((p) => p.thread_ts === on.ts));
      console.log(
        'acks',
        r.acks,
        'posts',
        r.count,
        'lost',
        await count(lost),
        'pairs',
        paired.rowCount,
        'orphan',
        (await count("intent='recovery'")) - paired.rowCount,
        'writes',
        r.writes + r.taskWrites,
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
