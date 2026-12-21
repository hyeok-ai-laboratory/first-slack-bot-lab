import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { refresh } from '../18/setup.mjs';
import { reader } from '../54/smoke.mjs';

export async function checkLookup({ lab, question, respond, posts, pages, withdrawn, style }) {
  const { pool } = lab;
  const pending = async () => (await pool.query('select id from lab54.pending()')).rows;
  await question('EvLookup');
  assert.deepEqual(await pending(), []);
  await pool.query(readFileSync(new URL('./lookup.sql', import.meta.url), 'utf8'));
  const valid = [{ id: 'EvLookup' }];
  assert.deepEqual(await pending(), valid);
  if (process.argv[4] === 'retire') {
    const { recovery } = await import('../152/recovery.mjs');
    await recovery({ lab, respond, posts, pages, style });
    return;
  }
  for (const mutation of [
    "update inbox set receipt_verified=false where id='EvRoot'",
    "update inbox set actor='UOTHER' where id='EvRoot'",
    "update inbox set reply=reply||'x' where id='EvLookup'",
    "update inbox set thread='other' where id='EvLookup'",
    "update inbox set reply_snapshot='{}' where id='EvRoot'",
  ]) {
    const db = await pool.connect();
    try {
      await db.query('begin');
      assert.equal((await db.query(mutation)).rowCount, 1);
      assert.equal(
        (await db.query("update inbox set sending=now() where id='EvLookup'")).rowCount,
        0,
      );
    } finally {
      await db.query('rollback');
      db.release();
    }
  }
  const read = await reader(lab);
  assert.deepEqual(read(), valid);
  const sent = await Promise.all(Array.from({ length: 6 }, () => respond('EvLookup')));
  assert.equal(sent.filter(Boolean).length, 1);
  assert.equal(posts[2], posts[1]);
  await question('EvRefresh');
  assert.deepEqual(await pending(), [{ id: 'EvRefresh' }]);
  assert.equal(await refresh(pool, pages), 'ready');
  assert.equal(await respond('EvRefresh'), false);
  await question('EvWithdraw');
  assert.deepEqual(await pending(), [{ id: 'EvWithdraw' }]);
  await refresh(pool, withdrawn);
  assert.equal(await respond('EvWithdraw'), false);
  assert.equal(posts.length, 3);
  assert.equal(
    (await pool.query('select 1 from proposal union all select 1 from task_requests')).rowCount,
    0,
  );
  console.log(
    style,
    'lookup candidates 0 -> 1, blocked 5, valid 1/6, recollected 0, withdrawn 0, proposals 0',
  );
}
