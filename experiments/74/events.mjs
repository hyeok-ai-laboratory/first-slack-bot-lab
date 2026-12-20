import assert from 'node:assert/strict';
import { setTimeout as wait } from 'node:timers/promises';
export async function until(label, test, limit = 35000) {
  const end = Date.now() + limit;
  while (Date.now() < end) {
    if (await test()) return;
    await wait(200);
  }
  throw Error('timeout: ' + label);
}

export function mentions(pool, control) {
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
  return ask;
}
