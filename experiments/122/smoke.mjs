import assert from 'node:assert/strict';
import { copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import { cluster } from '../8/cluster.mjs';
import { local } from '../64/local.mjs';
import { until } from '../74/events.mjs';
import { operator } from './transport.mjs';

await cluster(
  async (lab) => {
    const { fixture, worker, control } = await local(lab, 'tasks');
    const cmd = await operator(lab);
    const api = lab.home + '/team/api.mjs';
    const source = readFileSync(api, 'utf8');
    assert.match(source, /const mock = true;/);
    writeFileSync(api, "process.env.LAB_WRITE_CONTROL='1';\n" + source);
    copyFileSync('team/write-control.sql', lab.home + '/team/write-control.sql');
    let pool = lab.pool;
    const stopFixture = fixture();
    let stop,
      seq = 0;
    const stamp = () => (Date.now() / 1000).toFixed(3) + String(seq).padStart(3, '0');
    async function start() {
      const count = (await control()).connections;
      stop = worker();
      await until('socket', async () => (await control()).connections > count, 95000);
    }
    async function ask(cmd, pattern, thread, ts = stamp()) {
      const e = { i: 0, id: 'Receiver' + ++seq, ts, cmd, thread };
      await control({ events: [e, e] });
      await until(
        'receipt ' + seq,
        async () =>
          (
            await pool.query(
              'select 1 from inbox where id=$1 and receipt_verified and sent is not null',
              ['Ev' + e.id],
            )
          ).rowCount === 1,
      );
      const { count, posts } = await control({ from: seq - 1 });
      assert.equal(count, seq);
      assert.equal(posts[0].channel, 'CLABONLY');
      assert.equal(posts[0].thread_ts, thread ?? ts);
      assert.match(posts[0].text, pattern);
      return ts;
    }
    try {
      await until('fixture', async () =>
        control().then(
          () => true,
          () => false,
        ),
      );
      assert.equal(cmd('status', 1), '');
      await start();
      assert.equal(cmd('status'), 'paused 1');
      assert.equal(cmd('resume 1; status', 2), '');
      const note = await ask('회의록 반영해줘', /대기 → 진행/);
      const task = await ask('업무 등록 가상점검', /신규 → 대기/);
      await ask('승인', /승인 중지/, note);
      await ask('승인', /승인 중지/, task);
      const delayed = stamp();
      const before = await control();
      assert.deepEqual([before.writes, before.taskWrites], [0, 0]);
      assert.equal(cmd('resume 1'), 'enabled 2');
      assert.equal(cmd('pause 1', 3), 'conflict');
      await ask('승인', /승인 중지/, note, delayed);
      await ask('승인', /재조회 확인/, note);
      await ask('승인', /재조회 확인/, note);
      assert.equal(cmd('pause 2'), 'paused 3');
      await stop();
      stop = undefined;
      pool = await lab.restart();
      assert.equal(cmd('status'), 'paused 3');
      await start();
      assert.equal(cmd('status'), 'paused 3');
      await ask('결과', /재조회 확인/, note);
      await ask('승인', /승인 중지/, task);
      assert.equal(cmd('resume 3'), 'enabled 4');
      await pool.query('alter table inbox disable trigger guard_approval');
      assert.equal(cmd('status', 1), '');
      await ask('승인', /승인 중지/, task);
      assert.equal((await control()).taskWrites, 0);
      await pool.query('alter table inbox enable trigger guard_approval');
      await ask('승인', /재조회 확인/, task);
      await ask('승인', /재조회 확인/, task);
      const r = await control();
      assert.deepEqual([r.acks, r.count, r.writes, r.taskWrites], [seq * 2, seq, 1, 1]);
      console.log(
        'SSH initial paused 1, restart paused 3, stale conflict, disabled guard blocked, writes 1+1, acks',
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
