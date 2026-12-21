import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, copyFileSync } from 'node:fs';
import { cluster } from '../8/cluster.mjs';
import { local } from '../64/local.mjs';
import { until } from '../74/events.mjs';
import { configure, inject } from '../142/fixture.mjs';
await cluster(
  async (lab) => {
    let { pool } = lab;
    const { control, worker, fixture } = await local(lab, 'tasks');
    const dest = lab.home + '/team/';
    const api = dest + 'api.mjs';
    const server = dest + 'fixture.mjs';
    writeFileSync(api, configure(readFileSync(api, 'utf8')));
    writeFileSync(server, inject(readFileSync(server, 'utf8')));
    copyFileSync('team/write-control.sql', dest + 'write-control.sql');
    const stopFixture = fixture();
    let stop,
      count = 0;
    const start = async () => {
      const connections = (await control()).connections;
      stop = worker();
      await until('connected', async () => (await control()).connections > connections, 95000);
    };
    async function ask(cmd, pattern, thread) {
      const ts = (Date.now() / 1000).toFixed(3) + String(count + 1).padStart(3, '0');
      const e = { cmd, thread, ts, id: 'Lookup' + (count + 1), i: 0 };
      await control({ events: [e, e] });
      await until(
        'verified ' + e.id,
        async () =>
          (await pool.query('select 1 from inbox where id=$1 and receipt_verified', ['Ev' + e.id]))
            .rowCount === 1,
      );
      await until('both acknowledgements', async () => (await control()).acks === (count + 1) * 2);
      const r = await control({ from: count });
      count++;
      assert.deepEqual([r.count, r.acks, r.posts.length], [count, count * 2, 1]);
      const [post] = r.posts;
      assert.equal(post.channel, 'CLABONLY');
      assert.equal(post.thread_ts, thread ?? ts);
      assert.match(post.text, pattern);
      if (post.text.startsWith('미확인')) assert.doesNotMatch(post.text, /notion|→/);
      return ts;
    }
    try {
      await until('fixture', () =>
        control().then(
          () => true,
          () => false,
        ),
      );
      await start();
      assert.equal(
        (await pool.query('select switch_approvals(1,false) as value')).rows[0].value,
        'enabled 2',
      );
      const root = await ask('회의록 근거 A', /확정 회의록 “A → 진행” .*notion.*2023-/);
      await ask('그 이유는?', /변경 사유 미확인/, root);
      await ask('승인', /제안이 없습니다/, root);
      await ask('회의록 근거 AA', /^미확인/);
      await stop();
      stop = undefined;
      pool = await lab.restart();
      await start();
      await ask('변경 이력', /직전 확정 결정 미확인/, root);
      await control({ revise: '완료' });
      await ask('그 이유는?', /^미확인/, root);
      const fresh = await ask('회의록 근거 A', /A → 완료/);
      await ask('변경 이력', /진행 → 완료/, fresh);
      await control({ confirmed: false });
      await ask('회의록 근거 A', /^미확인/);
      assert.equal(
        (await pool.query('select 1 from proposal union all select 1 from task_requests')).rowCount,
        0,
      );
      let r = await control();
      assert.deepEqual([r.acks, r.count, r.writes, r.taskWrites], [18, 9, 0, 0]);
      console.log('restart, read only 18 acks 9 posts 0 proposals 0 writes');
      await control({ reset: true });
      const next = await ask('회의록 반영해줘', /대기 → 진행/);
      await ask('승인', /재조회 확인/, next);
      await ask('결과', /재조회 확인 .*진행/, next);
      r = await control();
      assert.deepEqual([r.acks, r.count, r.writes, r.taskWrites], [24, 12, 1, 0]);
      console.log('new proposal after lookup: 24 acks 12 posts 1 verified write');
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
