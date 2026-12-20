import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { setTimeout as wait } from 'node:timers/promises';
import { local } from '../64/local.mjs';
import { observe, tick } from '../60/setup.mjs';
import flow from '../../workflows/service-observation.json' with { type: 'json' };

async function until(label, test, limit = 35000) {
  const end = Date.now() + limit;
  while (Date.now() < end) {
    if (await test()) return;
    await wait(200);
  }
  throw Error('timeout: ' + label);
}

await observe(
  async (lab) => {
    const { pool } = lab;
    await pool.query(
      'drop table lab60.socket;create view lab60.socket as select * from public.socket_health',
    );
    const { fixture, worker, control } = await local(lab, 'tasks');
    const stopFixture = fixture();
    let stop;
    try {
      stop = worker();
      await until(
        'hello',
        async () =>
          (await pool.query('select 1 from socket_health where connected')).rowCount === 1,
        95000,
      );
      const pulse = async () => (await pool.query(tick)).rows[0].recorded;
      const status = async () => (await pool.query(flow.nodes[1].parameters.query)).rows[0];
      let seq = 0;
      async function ask(cmd, pattern, thread, drop = false) {
        const ts = String(1700000010 + ++seq) + '.000001';
        const e = { i: 0, id: 'Task' + seq, cmd, ts, thread };
        await control({ events: [e, e], drop });
        await until(
          'receipt ' + seq,
          async () =>
            (await pool.query('select 1 from inbox where event_ts=$1 and sent is not null', [ts]))
              .rowCount === 1,
        );
        const { count, posts } = await control({ from: seq - 1 });
        assert.equal(count, seq);
        assert.equal(posts.length, 1);
        const [post] = posts;
        assert.equal(post.channel, 'CLABONLY');
        assert.equal(post.thread_ts, thread ?? ts);
        assert.match(post.text, pattern);
        return ts;
      }
      for (const [cmd, preview, done, writes] of [
        ['업무 등록 가상점검', /신규 → 대기/, /재조회 확인.*대기/, 1],
        ['업무 가상점검 진행으로 변경해줘', /대기 → 진행/, /재조회 확인.*진행/, 2],
      ]) {
        const root = await ask(cmd, preview);
        await ask('승인', /반영 여부 미확인/, root, true);
        assert.equal((await control()).taskWrites, writes);
        assert.equal(
          (await pool.query("select 1 from proposal where state='writing'")).rowCount,
          0,
        );
        assert.equal(
          (
            await pool.query("select 1 from task_requests where state='writing' and thread=$1", [
              root,
            ])
          ).rowCount,
          1,
        );
        await until('unconfirmed sample', pulse);
        const r = await status();
        console.log(
          'writes',
          writes,
          'proposal only 0, combined',
          r.pending_writes,
          r.service_state,
          r.clean_samples,
        );
        assert.deepEqual(
          [r.pending_writes, r.service_state, r.clean_samples],
          [1, 'unconfirmed', 0],
        );
        await control({ fault: null });
        await ask('결과', done, root);
        await ask('승인', done, root);
        const checked = await control();
        assert.deepEqual([checked.taskWrites, checked.writes], [writes, 0]);
        const cleared = await status();
        assert.deepEqual([cleared.pending_writes, cleared.service_state], [0, 'unconfirmed']);
        await until('clean sample', pulse);
        const fresh = await status();
        assert.deepEqual(
          [fresh.pending_writes, fresh.service_state, fresh.clean_samples],
          [0, 'collecting', 1],
        );
        console.log(
          'readback, duplicate approval, total changes',
          writes,
          'clean samples',
          fresh.clean_samples,
        );
      }
      assert.equal(
        (await pool.query("select 1 from task_requests where state='applied'")).rowCount,
        2,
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
