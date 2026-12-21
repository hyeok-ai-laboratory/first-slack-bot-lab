import test from 'node:test';
import assert from 'node:assert/strict';
import { validate } from '../experiments/175/check.mjs';

test('채널 외 수신처와 고립된 복구, 이전 알림 및 중복 발송을 거절한다', () => {
  const post = (text, thread_ts = 'watch') => ({ text, thread_ts, channel: 'CLABONLY' });
  const good = {
    acks: 2,
    count: 4,
    writes: 0,
    taskWrites: 0,
    posts: [
      post('등록'),
      post('긴급 · 안내'),
      post('복구 · 안내'),
      post('⏰ 알림 #2 · 새점검', null),
    ],
  };
  const check = (r) => validate(r, [['watch', '등록']], 'watch');
  check(good);
  for (const change of [
    (r) => (r.posts[3].channel = 'USER'),
    (r) => (r.posts[2].thread_ts = 'other'),
    (r) => (r.posts[1].text = '복구 · 안내'),
    (r) => (r.posts[3].text = '⏰ 알림 #1 · 이전점검'),
    (r) => r.posts.push(r.posts[3]),
    (r) => r.posts.reverse(),
    (r) => r.taskWrites++,
    (r) => r.acks--,
  ]) {
    const r = structuredClone(good);
    change(r);
    assert.throws(() => check(r));
  }
});
