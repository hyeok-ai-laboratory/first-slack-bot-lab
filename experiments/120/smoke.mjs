import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { controlled } from '../32/setup.mjs';
import { session } from '../32/ssh.mjs';

await controlled(async (lab) => {
  const cmd = await session(lab);
  const sql = readFileSync(new URL('../117/pause.sql', import.meta.url), 'utf8');
  const db = await lab.pool.connect();
  try {
    await db.query('set search_path=public');
    for (const rev of [
      '87acfbb0333b50d88f119dbb54ba1850922911a4',
      '1b8ea2e24f3101da2229b5380ec2303f5c44d5cd',
      '87acfbb0333b50d88f119dbb54ba1850922911a4',
    ]) {
      await db.query(execFileSync('git', ['show', rev + ':team/schema.sql'], { encoding: 'utf8' }));
      await db.query(sql);
      assert.equal(cmd('status'), 'paused 1');
      const { rows } = await db.query(`insert into inbox(id,scope,actor,thread,intent,event_ts)
        values(gen_random_uuid()::text,'test','lab','thread','approve',extract(epoch from clock_timestamp())::text) returning reply`);
      assert.match(rows[0].reply, /승인 중지/);
      console.log(rev.slice(0, 7), 'paused 1 blocked');
    }
    assert.equal(cmd('resume 1'), 'enabled 2');
    await db.query(sql);
    assert.equal(cmd('status'), 'enabled 2');
    assert.equal(cmd('pause 1', 3), 'conflict');
    assert.equal(cmd('pause 2'), 'paused 3');
    console.log('enabled 2 preserved, stale command rejected, paused 3');
  } finally {
    db.release(true);
  }
});
