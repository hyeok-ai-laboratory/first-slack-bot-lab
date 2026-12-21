import assert from 'node:assert/strict';
import test from 'node:test';
import { roots, questions, envelopes, verify } from '../experiments/165/batch.mjs';

test('소켓 여섯 스레드 입력은 정순과 역순의 같은 이벤트이며 다른 계정과 ID가 분리된다', () => {
  const first = roots(),
    next = questions(first);
  assert.deepEqual(
    next.map((x) => x.thread),
    first.map((x) => x.ts).reverse(),
  );
  for (const events of [first, next]) {
    const sent = envelopes(events);
    assert.equal(sent.length, 14);
    assert.equal(new Set(sent.map((x) => x.id)).size, 7);
    for (const e of events) assert.equal(sent.filter((x) => x.id === e.id && x.i === 0).length, 2);
    assert.equal(sent.filter((x) => x.i !== 0).length, 2);
  }
});
test('합계만 같은 다른 스레드나 채널, 접수 미확인과 근거 바꿔치기를 거절한다', () => {
  const first = roots(),
    next = questions(first);
  const text = '확정 회의록 “A → 진행” · notion';
  const posts = first.flatMap((p) =>
    [text, text + '\n변경 사유 미확인 · 결정 내용만 확인했습니다.'].map((text) => ({
      text,
      thread_ts: p.ts,
      channel: 'CLABONLY',
    })),
  );
  const rows = first.map((p, i) => ({
    event_id: 'EvBatchWhy' + i,
    thread: p.ts,
    root_id: 'Ev' + p.id,
    matched: true,
    verified: true,
  }));
  verify(first, next, posts, rows);
  for (const mutate of [
    (d) => (d.posts[1].thread_ts = first[1].ts),
    (d) => (d.posts[1].channel = 'COTHER'),
    (d) => (d.posts[3].text += 'x'),
    (d) => (d.rows[1].root_id = d.rows[0].root_id),
    (d) => (d.rows[2].event_id = d.rows[3].event_id),
    (d) => (d.rows[3].verified = false),
    (d) => (d.rows[4].matched = false),
  ]) {
    const copy = structuredClone({ posts, rows });
    mutate(copy);
    assert.throws(() => verify(first, next, copy.posts, copy.rows));
  }
});
