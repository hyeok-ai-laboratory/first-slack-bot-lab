import assert from 'node:assert/strict';
import { writeFileSync, readFileSync, renameSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { plan } from '../170/check.mjs';
import { until } from '../74/events.mjs';

export async function check({ known, home, pool, control, send, receipt }) {
  const renew = async () => {
    await delay(25);
    const file = home + '/credit.json';
    writeFileSync(file + '.tmp', JSON.stringify(plan(Date.now())));
    renameSync(file + '.tmp', file);
  };
  async function ask(cmd, pattern, thread) {
    const from = (await control()).count;
    const ts = await send(cmd, thread);
    await receipt(ts);
    const { posts } = await control({ from });
    assert.equal(posts.length, 1);
    assert.equal(posts[0].thread_ts, thread ?? ts);
    assert.match(posts[0].text, pattern);
    return ts;
  }
  async function unconfirmed(posts, writes) {
    const now = (await pool.query('select posts::int,writes::int from bot_now')).rows;
    assert.deepEqual(now, [{ posts, writes }]);
  }
  async function waitRow(ts, held) {
    await until('final state', async () => {
      const result = await pool.query(
        'select sending is not null as held, suppressed_at is not null as closed from inbox where event_ts=$1 and sent is null and not receipt_verified and response_ts is null',
        [ts],
      );
      const [row] = result.rows;
      return result.rowCount === 1 && row.held === held && row.closed === !held;
    });
  }
  async function interrupt(root) {
    writeFileSync(home + '/lose-late-' + (root ? 'write' : 'post'), '{}', { flag: 'wx' });
    const ts = await send(root ? '승인' : '회의록 근거 A', root);
    await until(
      'paused',
      async () => JSON.parse(readFileSync(home + '/runtime-state.json', 'utf8')).plan === null,
    );
    await waitRow(ts, !known && !root);
  }
  assert.equal((await pool.query('select switch_approvals(1,false) as s')).rows[0].s, 'enabled 2');
  await renew();
  await interrupt();
  for (const [table, cmd, pattern] of [
    ['proposal', '회의록 반영해줘', /대기 → 진행/],
    ['task_requests', '업무 등록 가상점검', /신규 → 대기/],
  ]) {
    await renew();
    const root = await ask(cmd, pattern);
    await interrupt(root);
    const { rows } = await pool.query('select state from ' + table + ' where thread=$1', [root]);
    assert.deepEqual(rows, [{ state: known ? 'stale' : 'writing' }]);
  }
  const before = await control({ from: 0 });
  assert.deepEqual([before.acks, before.count, before.writes, before.taskWrites], [10, 2, 0, 0]);
  assert(before.posts.every((p) => p.channel === 'CLABONLY'));
  await unconfirmed(known ? 0 : 1, known ? 0 : 2);
  console.log(
    known
      ? 'blocked before fetch: 0 posts held, 0 writes held'
      : 'baseline: 1 post held, 2 writes held',
  );
  if (!known) return;

  await renew();
  const next = await ask('회의록 반영해줘', /대기 → 진행/);
  await control({ drop: true });
  await ask('승인', /재조회 확인/, next);
  await ask('결과', /재조회 확인/, next);
  await unconfirmed(0, 0);
  console.log('PATCH response dropped: readback confirmed');
  for (const fault of ['lost', 'receipt']) {
    const from = (await control({ fault })).count;
    const ts = await send('회의록 근거 A');
    await until('post recorded', async () => (await control()).count === from + 1);
    await control({ fault: null });
    await waitRow(ts, true);
  }
  await ask('회의록 근거 A', /A/);
  const r = await control({ from: 0 });
  assert.deepEqual([r.acks, r.count, r.writes, r.taskWrites], [22, 8, 1, 0]);
  assert(r.posts.every((p) => p.channel === 'CLABONLY'));
  await unconfirmed(2, 0);
  console.log('lost and mismatched receipts held: 22 acks, 8 posts, 1 write, 0 repeats');
}
