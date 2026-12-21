import assert from 'node:assert/strict';
import { until } from '../74/events.mjs';
import { group, checkActors } from '../187/actors.mjs';

export async function check({ pool, control }) {
  assert.equal((await pool.query('select switch_approvals(1,false) as s')).rows[0].s, 'enabled 2');
  const sent = [];
  let seq = 0;
  const timestamp = () => (Date.now() / 1000).toFixed(3) + String(++seq).padStart(3, '0');
  const roots = group(
    Array.from({ length: 6 }, (_, i) => ({
      id: 'ChoiceRoot' + i,
      cmd: '회의록 반영해줘',
      ts: timestamp(),
    })),
  );
  function action(index, cmd, i = index) {
    const ts = timestamp();
    return { cmd, i, ts, id: 'Choice' + seq, thread: roots[index].ts };
  }
  async function round(events, patterns, writes) {
    const from = sent.length;
    sent.push(...events);
    await control({ events: [...events, ...events.toReversed()] });
    const n = sent.length;
    await until(
      'choice receipt ' + n,
      async () =>
        (await pool.query('select 1 from inbox where sent is not null and receipt_verified'))
          .rowCount === n,
      90000,
    );
    const r = await control({ from });
    assert.deepEqual(
      [r.acks, r.count, r.posts.length, r.writes, r.taskWrites],
      [2 * n, n, events.length, writes, 0],
    );
    checkActors(sent, (await pool.query('select id,actor,thread from inbox')).rows);
    for (const [k, e] of events.entries()) {
      const replies = r.posts.filter((p) => p.thread_ts === (e.thread ?? e.ts));
      assert.equal(replies.length, 1);
      assert.equal(replies[0].channel, 'CLABONLY');
      assert.match(replies[0].text, patterns[k]);
    }
    console.log('acks', r.acks, 'replies', r.count, 'writes', r.writes);
  }
  async function states(expected) {
    const { rows } = await pool.query(`select p.thread,p.state,p.actor=i.actor as owner
      from proposal p join inbox i on i.thread=p.thread and p.scope=i.scope and i.intent='preview'`);
    validateStates(roots, rows, expected);
  }
  await round(
    roots,
    roots.map(() => /대기 → 진행/),
    0,
  );
  await states(roots.map(() => 'pending'));
  await round(
    roots.map((_, i) => action(i, '승인', (i + 1) % 6)),
    roots.map(() => /요청자만 처리/),
    0,
  );
  await states(roots.map(() => 'pending'));
  await round(
    [action(0, '보류'), action(1, '수정 요청'), action(2, '반려')],
    [/보류했습니다/, /수정 요청을 기록/, /반려했습니다/],
    0,
  );
  const closed = ['held', 'revision_requested', 'rejected'];
  await states([...closed, 'pending', 'pending', 'pending']);
  const applied = /재조회 확인 · A 상태 진행/;
  await round([action(3, '승인')], [applied], 1);
  await states([...closed, 'applied', 'stale', 'stale']);
  await round(
    roots.map((_, i) => action(i, i === 3 ? '결과' : '승인')),
    [/종료된 제안/, /종료된 제안/, /종료된 제안/, applied, /종료된 제안/, /종료된 제안/],
    1,
  );
  await states([...closed, 'applied', 'stale', 'stale']);
}

export function validateStates(roots, rows, expected) {
  assert.equal(new Set(roots.map((r) => r.ts)).size, 6);
  assert.equal(expected.length, 6);
  assert.equal(rows.length, 6);
  for (const [i, e] of roots.entries()) {
    assert.deepEqual(
      rows.find((x) => x.thread === e.ts),
      { thread: e.ts, state: expected[i], owner: true },
    );
  }
}
