import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, unlinkSync, symlinkSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { cluster } from '../8/cluster.mjs';
import { operator } from '../122/transport.mjs';
import { sample } from '../163/sample.mjs';
import { initial, evaluate } from '../170/gate.mjs';
import { minutes } from '../173/receiver.mjs';
import { wrap } from './observe.mjs';

// Never write fixtures in a checkout or the caller's working directory.
assert.equal(new URL('../../', import.meta.url).pathname, process.cwd() + '/');
assert.match(process.cwd(), /\/toast-candidate-[a-zA-Z0-9]{6}$/);
await cluster(
  async (lab) => {
    const { home, pool } = lab;
    symlinkSync(resolve('node_modules'), home + '/node_modules', 'dir');
    const read = (path) => readFileSync(path, 'utf8');
    await pool.query(read('team/write-control.sql'));
    await pool.query(read('experiments/173/window.sql'));
    const end = Date.now() - 2000;
    const at = (ms) => new Date(end + ms).toISOString();
    const d = sample();
    Object.assign(d, {
      checkedAt: at(-86600000),
      start: at(-86500000),
      observe: at(-86450000),
      stop: at(100000),
      end: at(110000),
      validUntil: at(120000),
      expiresAt: at(130000),
    });
    const month = (ms) => at(ms + 9 * 3600000).slice(0, 7);
    const row = d.monthly['2030-12'];
    d.monthly = { [month(-86500000)]: row, [month(109999)]: row };
    const raw = JSON.stringify(d);
    const journal = JSON.stringify(evaluate(raw, initial(), end));
    const digest = JSON.parse(journal).plan;
    assert.ok(digest);
    writeFileSync('credit.json', raw, { flag: 'wx' });
    writeFileSync('runtime-state.json', journal, { flag: 'wx' });
    await pool.query("select bind_approval_scope('lab')");
    await pool.query(
      'insert into socket_health values (true,clock_timestamp(),pg_postmaster_start_time(),true,1)',
    );
    await pool.query(
      `insert into bot_sample(observed,boot,generation,link,posts,writes,cost_plan)
 select $1::timestamptz-n*interval '1 minute',pg_postmaster_start_time(),1,'connected',0,0,$2
 from generate_series(1440,0,-1) n`,
      [at(0), digest],
    );
    await pool.query(
      `insert into note_sync(scope,checked,outcome,scheduled_at,scheduled_result,run_since,run_samples)
 values('lab',$1,'ready',$1,'ready',$1::timestamptz-interval '24 hours',1441)`,
      [at(0)],
    );
    const ssh = await operator(lab);
    const gap = () => pool.query('update bot_sample set cost_plan=null where seq=721');
    const restore = () => pool.query('update bot_sample set cost_plan=$1 where seq=721', [digest]);
    function check(label, count, seconds, code) {
      const line = ssh('observe 1', code);
      const result = code === 0 ? 'window_met' : 'window_pending';
      assert.equal(
        line,
        result +
          ' revision=1 receiver=sampled_24h collection=ready timely=true samples=' +
          count +
          ' overlap_seconds=' +
          seconds,
      );
      console.log(label, result, count, seconds);
    }
    await gap();
    check('original-gap', 1441, 86400, 0);
    writeFileSync('team/writes.mjs', wrap(read('team/writes.mjs')));
    check('gap', 720, 43140, 4);
    await restore();
    check('complete', 1441, 86400, 0);
    await pool.query("update bot_sample set cost_plan=repeat('a',64) where seq=721");
    check('different', 720, 43140, 4);
    await restore();
    unlinkSync('credit.json');
    check('missing', 0, 0, 4);
    writeFileSync('credit.json', raw + '\n');
    check('changed', 0, 0, 4);
    assert.equal(ssh('observe 2', 3), 'conflict');
    // Simulate a change while the DB transport has the previous query.
    writeFileSync('credit.json', raw);
    const docker = home + '/docker';
    const stub = read(docker);
    assert.equal(stub.split('await db.connect();').length, 2);
    writeFileSync(
      docker,
      stub.replace('await db.connect();', "await db.connect(); fs.unlinkSync('credit.json');"),
    );
    assert.equal(ssh('observe 1', 1), '');
    writeFileSync(docker, stub);
    console.log('mid-query loss: no result');

    assert.equal(ssh('status'), 'paused 1');
    assert.equal(read('runtime-state.json'), journal);
    assert.equal((await pool.query('select count(*)::int as n from bot_sample')).rows[0].n, 1441);
    console.log('conflict, paused 1, journal unchanged');
  },
  new URL('../../team/schema.sql', import.meta.url),
);

// Keep the real one-minute schedule. Link only the two disposable fixture files.
unlinkSync('runtime-state.json');
await minutes(async (lab) => {
  const ssh = await operator(lab);
  for (const name of ['credit.json', 'runtime-state.json']) symlinkSync(join(lab.home, name), name);
  return (expected) => {
    const line = ssh('observe 1', 4);
    assert.equal(
      line,
      'window_pending revision=1 receiver=collecting collection=ready timely=true samples=' +
        expected +
        ' overlap_seconds=0',
    );
    assert.equal(ssh('status'), 'paused 1');
    console.log('ssh pending', expected);
  };
});
