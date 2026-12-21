import assert from 'node:assert/strict';
import { readFileSync, symlinkSync } from 'node:fs';
import { cluster } from '../8/cluster.mjs';
import { operator } from '../122/transport.mjs';

await cluster(
  async (lab) => {
    const db = lab.pool;
    symlinkSync(process.cwd() + '/node_modules', lab.home + '/node_modules', 'dir');
    const cmd = await operator(lab);
    await db.query(readFileSync('team/write-control.sql', 'utf8'));
    assert.equal(cmd('observe 1', 1), '');
    await db.query("select bind_approval_scope('fake-old')");
    assert.equal(cmd('observe 1', 1), '');
    assert.equal(cmd('observe 1; resume 1', 2), '');
    await db.query(`
   insert into socket_health values(true,now(),pg_postmaster_start_time(),true,1);
   select record_bot_sample();
   insert into note_sync(scope,checked,outcome,scheduled_result,scheduled_at,run_since,run_samples)
   values('fake-old',now(),'ready','ready',now(),now(),1)`);
    const start = cmd('observe 1', 4);
    assert.equal(
      start,
      'window_pending revision=1 receiver=collecting collection=ready timely=true samples=1 overlap_seconds=0',
    );
    await db.query("select bind_approval_scope('fake-current')");
    assert.equal(cmd('observe 1', 3), 'conflict');
    assert.equal(cmd('observe 2', 1), '');
    await db.query(
      "insert into note_sync(scope,checked,outcome) values('fake-current',now(),'unavailable')",
    );
    const end = cmd('observe 2', 4);
    assert.match(
      end,
      /^window_pending revision=2 .*collection=unavailable timely=false samples=0 overlap_seconds=0$/,
    );
    assert.doesNotMatch(end, /fake/);
    assert.equal(cmd('status'), 'paused 2');
    assert.equal((await db.query('select count(*) from bot_sample')).rows[0].count, '1');
    console.log(start);
    console.log('stale revision conflict, missing scope refused, injection refused');
    console.log(end);
    console.log('paused 2 unchanged, receiver samples 1');
  },
  new URL('../../team/schema.sql', import.meta.url),
);
