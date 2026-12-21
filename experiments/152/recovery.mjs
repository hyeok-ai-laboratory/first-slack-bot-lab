import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { refresh } from '../18/setup.mjs';
import { verifyRetirement } from '../114/check.mjs';

export async function recovery({ lab, respond, posts, pages, style }) {
  const { pool } = lab;
  const before = posts.length;
  assert.equal(await refresh(pool, pages), 'ready');
  assert.equal(await respond('EvLookup'), false);
  await verifyRetirement(lab, 1);
  // The failed minute remains in the history. Let PostgreSQL choose the next slot.
  const end = performance.now() + 75000;
  for (;;) {
    assert(performance.now() < end, 'next sample timed out');
    await pool.query('update socket_health set observed=clock_timestamp() where singleton');
    if ((await pool.query('select record_bot_sample() as recorded')).rows[0].recorded) break;
    await sleep(1000);
  }
  const { rows } = await pool.query(
    'select state,clean_samples,clean_seconds,pending_posts,pending_writes from bot_observation',
  );
  assert.deepEqual(rows, [
    {
      state: 'collecting',
      clean_samples: '1',
      clean_seconds: '0',
      pending_posts: '0',
      pending_writes: '0',
    },
  ]);
  assert.deepEqual((await pool.query('select posts from bot_sample order by seq')).rows, [
    { posts: '1' },
    { posts: '0' },
  ]);
  assert.equal(
    (await pool.query('select 1 from proposal union all select 1 from task_requests')).rowCount,
    0,
  );
  assert.equal(posts.length, before);
  console.log(style, 'old 1, new 0, clean 1, seconds 0, no additional posts or writes');
}
