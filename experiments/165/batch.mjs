import assert from 'node:assert/strict';

const seq = Array.from({ length: 6 }, (_, i) => i);
function event(name, i, cmd, thread) {
  return {
    id: name + i,
    cmd,
    thread,
    i: 0,
    ts: (Date.now() / 1000).toFixed(3) + String(i + 1).padStart(3, '0'),
  };
}
export function roots() {
  return seq.map((i) => event('BatchRoot', i, '회의록 근거 A'));
}
export function questions(parents) {
  return seq.toReversed().map((i) => event('BatchWhy', i, '그 이유는?', parents[i].ts));
}
export function envelopes(group) {
  const outsider = { ...group[0], id: group[0].id + 'Other', i: 1 };
  return [outsider, ...group, ...group.toReversed(), outsider];
}
export function verify(parents, children, posts, rows) {
  assert.equal(posts.length, 12);
  assert.equal(rows.length, 6);
  assert.equal(new Set(parents.map((p) => p.ts)).size, 6);
  for (const p of parents) {
    const child = children.find((q) => q.thread === p.ts);
    assert(child);
    const answers = posts.filter((x) => x.thread_ts === p.ts);
    assert.equal(answers.length, 2);
    for (const answer of answers) {
      assert.equal(answer.channel, 'CLABONLY');
      assert.match(answer.text, /^확정 회의록 “A → 진행” .*notion/);
    }
    assert.equal(
      answers[1].text,
      answers[0].text + '\n변경 사유 미확인 · 결정 내용만 확인했습니다.',
    );
    assert.deepEqual(
      rows.find((row) => row.thread === p.ts),
      {
        thread: p.ts,
        event_id: 'Ev' + child.id,
        root_id: 'Ev' + p.id,
        matched: true,
        verified: true,
      },
    );
  }
}
