import assert from 'node:assert/strict';
import { mkdirSync, copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { target, fixtureTarget } from '../../team/target.mjs';
import { refresh } from '../18/setup.mjs';
import { pages, withdrawn } from '../48/sample.mjs';
import { isolated } from '../50/search.mjs';
import { install } from '../54/setup.mjs';
import { local } from '../64/local.mjs';
import { until } from '../74/events.mjs';
import { configure, inject } from '../142/fixture.mjs';

const alerts = process.argv[2] === 'alerts';
const reboot = process.argv[2] === 'reboot';
const beforePrefix = process.argv[2] === 'before-prefix';
const prefixed = beforePrefix || process.argv[2] === 'prefixed';
const joint = ['joint', 'before-joint'].includes(process.argv[2]);
const changing = joint || ['target-idle', 'target-write'].includes(process.argv[2]);
const idle = changing || process.argv[2] === 'idle';
const known = idle || prefixed || reboot || alerts || process.argv[2] === 'known';
const late = known || process.argv[2] === 'claimed';
const runtime = late || process.argv[2] === 'runtime';
const choices = process.argv[2] === 'choices';
const six = choices || process.argv[2] === 'six';
const batch = six || process.argv[2] === 'batch';
const notice = process.argv[2] === 'notice';
const proposal = notice || process.argv[2] === 'proposal';
assert(process.argv.length === 2 || ((runtime || batch || proposal) && process.argv.length === 3));
const read = (path) => readFileSync(path, 'utf8');
await isolated(async (lab) => {
  const { pool, home } = lab;
  await pool.query(read('team/schema.sql'));
  const team = home + '/team/';
  mkdirSync(team + 'nodes', { recursive: true });
  writeFileSync(
    team + 'nodes/Lookup.node.js',
    read('experiments/156/Lookup.node.js')
      .replace('/opt/team/', team)
      .replace('/opt/experiments/', resolve('experiments') + '/'),
  );
  const { control, worker, fixture } = await local(lab, 'tasks');
  const api = read(team + 'api.mjs');
  let server = read(team + 'fixture.mjs');
  if (six) {
    assert.match(api, /const mock = true;/);
    assert.match(api, /http:\/\/127\.0\.0\.1:\d+\//);
    assert.match(server, /server.listen\(\d+,'127\.0\.0\.1'\)/);
    writeFileSync(team + 'api.mjs', "process.env.LAB_WRITE_CONTROL='1';\n" + api);
  } else {
    writeFileSync(team + 'api.mjs', configure(api));
    server = inject(server);
  }
  if (late) server = (await import('../172/install.mjs')).inject(server);
  if (proposal || choices) {
    const stamp = "ts: '1700000001.000001'";
    assert.equal(server.split(stamp).length, 2);
    server = server.replace(stamp, "ts: (Date.now()/1000).toFixed(3)+'000'");
  }
  writeFileSync(team + 'fixture.mjs', server);
  copyFileSync('team/write-control.sql', team + 'write-control.sql');
  if (runtime) {
    const { install } = await import('../170/install.mjs');
    install(home);
    if (late) (await import('../172/install.mjs')).install(home, known);
  }
  if (prefixed || changing) (await import('../179/prefix.mjs')).prefix(home);
  const stopFixture = fixture();
  let stop;
  let count = 0;
  async function send(cmd, thread, stamp) {
    count++;
    const ts = stamp ?? (Date.now() / 1000).toFixed(3) + String(count).padStart(3, '0');
    const e = { cmd, thread, ts, id: 'Vector' + count, i: 0 };
    await control({ events: [e, e] });
    await until('both acks', async () => (await control()).acks === 2 * count);
    return ts;
  }
  const receipt = async (ts) =>
    until(
      'verified ' + count,
      async () =>
        (await pool.query('select 1 from inbox where event_ts=$1 and receipt_verified', [ts]))
          .rowCount === 1,
    );
  try {
    await until('fixture', () =>
      control().then(
        () => true,
        () => false,
      ),
    );
    if (idle) {
      const { startIfCurrent } = await import('../183/watch.mjs');
      const { check } = await import('../183/check.mjs');
      const targetLab = changing
        ? (await import('../186/lab.mjs')).lab(
            home,
            fixtureTarget,
            joint ? 'target-idle' : process.argv[2],
            control,
          )
        : null;
      await check({
        quota: joint
          ? await (await import('../193/stop.mjs')).setup(pool, process.argv[2] === 'before-joint')
          : null,
        targetLab,
        home,
        pool,
        control,
        begin: async () => {
          assert(!stop);
          const before = (await control()).connections;
          stop = startIfCurrent(home, () => (!targetLab || targetLab.allowed() ? worker() : null));
          if (!stop) return false;
          await until('idle connection', async () => (await control()).connections > before, 95000);
          return true;
        },
        end: async () => {
          const status = await stop();
          stop = undefined;
          return status;
        },
      });
      return;
    }
    stop = worker();
    await until('connected', async () => (await control()).connections > 0, 95000);
    const {
      rows: [{ scope }],
    } = await pool.query('select scope from bot_write_control where singleton');
    await install(pool, scope, target(fixtureTarget).note);
    await pool.query("update lab54.binding set style='single',edited='2023-11-14T22:13:21.000Z'");
    await pool.query(read('experiments/150/lookup.sql'));
    await pool.query(read('experiments/154/bind.sql'));
    await pool.query('create table lab156_decision(event_id text, allowed boolean not null)');
    await pool.query(read('experiments/158/notice.sql'));
    if (choices) {
      const { check } = await import('../189/check.mjs');
      await check({ pool, control });
      return;
    }
    if (beforePrefix) {
      const { baseline } = await import('../179/prefix.mjs');
      await baseline({ home, control, pool, send, receipt });
      return;
    }
    if (batch || reboot) {
      const { check } = reboot
        ? await import('../178/check.mjs')
        : await import('../165/check.mjs');
      await check({
        six,
        home,
        pool,
        control,
        restart: async () => {
          await stop();
          stop = undefined;
          const db = await lab.restart();
          const connections = (await control()).connections;
          stop = worker();
          await until(
            'reconnected',
            async () => (await control()).connections > connections,
            95000,
          );
          return db;
        },
      });
      return;
    }
    if (runtime) {
      if (alerts) {
        const { check } = await import('../175/check.mjs');
        await check({ home, pool, control, send, receipt });
        return;
      }
      if (late) {
        const { check } = await import('../172/check.mjs');
        await check({ known, home, pool, control, send, receipt });
        return;
      }
      const { check } = await import('../170/check.mjs');
      await check({ home, pool, control, send, receipt });
      return;
    }
    if (proposal) {
      const { check } = await import('../160/check.mjs');
      await check({ pool, control, send, receipt, notice });
      return;
    }
    const root = await send('회의록 근거 A');
    await receipt(root);
    assert.equal(await refresh(pool, pages.slice(0, 1)), 'incomplete');
    const question = await send('그 이유는?', root);
    await until(
      'partial collection blocked',
      async () =>
        (
          await pool.query(
            "select 1 from lab156_decision where event_id='EvVector2' and not allowed",
          )
        ).rowCount === 1,
    );
    assert.equal((await control()).count, 1);
    assert.equal((await pool.query('select 1 from lab50.question')).rowCount, 0);
    assert.equal(await refresh(pool, pages), 'ready');
    // Advance only the deadline. The normal receiver must reclaim and dispatch the same row.
    assert.equal(
      (
        await pool.query(
          'update inbox set next_try=now() where event_ts=$1 and attempts=1 and sent is null and sending is null',
          [question],
        )
      ).rowCount,
      1,
    );
    await receipt(question);
    assert.equal(
      (await pool.query('select attempts from inbox where event_ts=$1', [question])).rows[0]
        .attempts,
      2,
    );
    console.log('partial blocked, retry receipt verified');
    assert.equal(await refresh(pool, withdrawn), 'ready');
    await send('그 이유는?', root);
    await until(
      'withdrawn blocked',
      async () =>
        (
          await pool.query(
            "select 1 from lab156_decision where event_id='EvVector3' and not allowed",
          )
        ).rowCount === 1,
    );
    const r = await control({ from: 0 });
    assert.deepEqual([r.acks, r.count, r.writes, r.taskWrites], [6, 2, 0, 0]);
    for (const p of r.posts) {
      assert.equal(p.channel, 'CLABONLY');
      assert.equal(p.thread_ts, root);
      assert.match(p.text, /A → 진행.*notion/);
    }
    assert.match(r.posts[1].text, /변경 사유 미확인/);
    assert.deepEqual(
      (await pool.query('select event_id,allowed from lab156_decision order by event_id,allowed'))
        .rows,
      [
        { event_id: 'EvVector2', allowed: false },
        { event_id: 'EvVector2', allowed: true },
        { event_id: 'EvVector3', allowed: false },
      ],
    );
    assert.deepEqual((await pool.query('select event_id,matched from lab50.question')).rows, [
      { event_id: 'EvVector2', matched: true },
    ]);
    assert.equal(
      (await pool.query('select 1 from proposal union all select 1 from task_requests')).rowCount,
      0,
    );
    console.log('6 acks, 2 replies, 1 match, withdrawn blocked, 0 proposals, 0 writes');
    const absent = await send('회의록 근거 AA');
    await receipt(absent);
    await receipt(await send('그 이유는?', absent));
    const after = await control({ from: 2 });
    assert.deepEqual(
      [after.acks, after.count, after.posts.length, after.writes, after.taskWrites],
      [10, 4, 2, 0, 0],
    );
    for (const p of after.posts) {
      assert.equal(p.channel, 'CLABONLY');
      assert.equal(p.thread_ts, absent);
      assert.equal(p.text, '미확인 — 확정 회의록과 업무 상태를 확인해 주세요.');
    }
    assert.equal((await pool.query('select 1 from lab50.question')).rowCount, 1);
    assert.equal(
      (await pool.query('select 1 from proposal union all select 1 from task_requests')).rowCount,
      0,
    );
    console.log('unknown: 4 additional acks, 2 fixed notices, 0 additional searches or writes');
  } finally {
    try {
      if (stop) await stop();
    } finally {
      await stopFixture();
    }
  }
});
