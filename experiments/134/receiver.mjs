import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, copyFileSync } from 'node:fs';
import { cluster } from '../8/cluster.mjs';
import { local } from '../64/local.mjs';
import { until } from '../74/events.mjs';
import { inject } from './fixture.mjs';

await cluster(
  async (lab) => {
    const { fixture, worker, control } = await local(lab, 'tasks');
    const home = lab.home + '/team/';
    const path = home + 'fixture.mjs';
    writeFileSync(path, inject(readFileSync(path, 'utf8')));
    copyFileSync('team/write-control.sql', home + 'write-control.sql');
    // The loopback mock normally accepts six actors. Set only the test identity and opt into write control.
    const api = home + 'api.mjs';
    const source = readFileSync(api, 'utf8');
    assert.match(source, /const mock = true;/);
    const anchor = 'bot: auth.user_id,';
    assert.equal(source.split(anchor).length, 2);
    writeFileSync(
      api,
      "process.env.LAB_WRITE_CONTROL='1';\n" +
        source.replace(anchor, anchor + "tester:'ULABUSER',"),
    );
    let pool = lab.pool,
      stop,
      seq = 0,
      acks = 0,
      count = 0;
    const stopFixture = fixture();
    async function start() {
      const connections = (await control()).connections;
      stop = worker();
      await until('connected', async () => (await control()).connections > connections, 95000);
    }
    function event(cmd, thread, i = 0) {
      const ts = (Date.now() / 1000).toFixed(3) + String(++seq).padStart(3, '0');
      return { cmd, thread, i, id: 'Audience' + seq, ts };
    }
    async function send(e, fault = null, redelivery = false) {
      await control({ events: [e, e], fault, redelivery });
      acks += 2;
      await until('acks ' + e.id, async () => (await control()).acks === acks);
    }
    async function row(e) {
      return (await pool.query('select * from inbox where id=$1', ['Ev' + e.id])).rows[0];
    }
    async function reply(cmd, pattern, thread) {
      const e = event(cmd, thread);
      await send(e);
      await until('reply ' + e.id, async () => (await row(e))?.receipt_verified);
      const r = await control({ from: count });
      assert.equal(r.count, ++count);
      assert.equal(r.posts[0].channel, 'CLABONLY');
      assert.equal(r.posts[0].thread_ts, thread ?? e.ts);
      assert.match(r.posts[0].text, pattern);
      return e.ts;
    }
    const blocked = [];
    async function deny(thread, fault) {
      const e = event('승인', thread);
      const before = await control();
      await send(e, fault);
      await until('decision ' + e.id, async () => {
        const r = await row(e);
        return r?.suppressed_at || r?.sent;
      });
      const after = await control();
      assert.deepEqual(
        [after.extra, after.changes, after.writes, after.taskWrites, after.count],
        [true, before.changes + 1, before.writes, before.taskWrites, count],
      );
      const r = await row(e);
      assert(r.suppressed_at && !r.sending && !r.sent && !r.receipt_verified);
      blocked.push(e);
      await control({ fault: null });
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
        (await pool.query('select switch_approvals(1,false) as state')).rows[0].state,
        'enabled 2',
      );
      const foreign = event('회의록 반영해줘', undefined, 1);
      await send(foreign);
      assert.equal(await row(foreign), undefined);
      const note = await reply('회의록 반영해줘', /대기 → 진행/);
      const task = await reply('업무 등록 가상점검', /신규 → 대기/);
      await deny(note, 'noteJoin');
      await deny(task, 'taskJoin');
      await stop();
      stop = undefined;
      pool = await lab.restart();
      await start();
      for (const e of blocked) await send(e, null, true);
      await reply('업무 브리핑', /등록된 업무가 없습니다/);
      const recovered = await control();
      assert.deepEqual([recovered.writes, recovered.taskWrites], [0, 0]);
      await reply('승인', /재조회 확인/, note);
      await reply('승인', /재조회 확인/, task);
      const change = await reply('업무 가상점검 진행으로 변경', /대기 → 진행/);
      await deny(change, 'taskJoin');
      await send(blocked[2], null, true);
      await reply('승인', /재조회 확인/, change);
      await reply('업무 브리핑', /진행 1건.*가상점검/s);
      for (const e of blocked) assert.equal((await row(e)).attempts, 1);
      const r = await control();
      assert.deepEqual([r.changes, r.writes, r.taskWrites, r.count, r.acks], [3, 1, 2, 8, 30]);
      assert.equal(Number((await pool.query('select writes from bot_now')).rows[0].writes), 0);
      console.log(
        'foreign inbox 0, changed audience 3, stale writes and posts 0, fresh writes 1+2, acks',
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
