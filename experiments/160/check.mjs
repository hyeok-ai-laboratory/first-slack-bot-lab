import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { until } from '../74/events.mjs';

export async function check({ pool, control, send, receipt, notice }) {
  await pool.query(readFileSync(new URL('./proposal.sql', import.meta.url), 'utf8'));
  if (notice) await pool.query(readFileSync(new URL('../162/notice.sql', import.meta.url), 'utf8'));
  assert.equal((await pool.query('select switch_approvals(1,false) as s')).rows[0].s, 'enabled 2');
  let count = 0;
  async function ask(cmd, pattern, thread) {
    const ts = await send(cmd, thread);
    await receipt(ts);
    const r = await control({ from: count });
    assert.deepEqual([r.count, r.posts.length], [++count, 1]);
    const [p] = r.posts;
    assert.equal(p.channel, 'CLABONLY');
    assert.equal(p.thread_ts, thread ?? ts);
    assert.match(p.text, pattern);
    return ts;
  }
  const root = await ask('회의록 반영해줘', /대기 → 진행/);
  const cite = /확정 회의록 “A → 진행” .*notion.*2023-.*\n변경 사유 미확인/;
  await ask('그 이유는?', cite, root);
  assert.equal((await control()).writes, 0);
  console.log('pending citation delivered, 0 writes');
  await ask('승인', /재조회 확인 · A 상태 진행/, root);
  await ask('결과', /재조회 확인 · A 상태 진행/, root);
  await ask('그 이유는?', cite, root);
  assert.equal((await control()).writes, 1);
  console.log('applied citation delivered after approval and readback, 1 write');
  await control({ reset: true });
  if (notice) {
    await ask(
      '그 이유는?',
      /^반영 여부 미확인 — 중복 변경을 막기 위해 재시도하지 않았습니다\. 같은 스레드에서 봇을 멘션해 결과를 요청하세요\.$/,
      root,
    );
  } else {
    const changed = await send('그 이유는?', root);
    await until(
      'changed task processed',
      async () =>
        (
          await pool.query(
            'select 1 from inbox where event_ts=$1 and reply is not null and reply_snapshot is null',
            [changed],
          )
        ).rowCount === 1,
    );
  }
  await ask('결과', /반영 여부 미확인/, root);
  const r = await control({ from: 0 });
  assert.deepEqual([r.acks, r.count, r.writes, r.taskWrites], [14, notice ? 7 : 6, 1, 0]);
  assert.doesNotMatch(r.posts.at(-1).text, /notion|재조회 확인/);
  assert.deepEqual(
    (await pool.query('select event_id,matched from lab50.question order by event_id')).rows,
    ['EvVector2', 'EvVector5'].map((event_id) => ({ event_id, matched: true })),
  );
  assert.equal((await pool.query('select 1 from lab156_decision where allowed')).rowCount, 2);
  assert.equal(
    (await pool.query("select 1 from inbox where intent='why' and sent is null")).rowCount,
    notice ? 0 : 1,
  );
  console.log('14 acks, ' + r.count + ' posts, 2 matches, changed task 0 citations, 1 write');
}
