import test from 'node:test';
import assert from 'node:assert/strict';
import { confirmed } from '../experiments/178/check.mjs';
const reply = { channel: 'CLABONLY', thread_ts: 'one', text: '재조회 확인' };
const expected = [['one', /재조회 확인/]];
const good = { acks: 2, count: 1, writes: 1, taskWrites: 0, posts: [reply] };

test('재시작 전후 회신 수와 일치하더라도 대상이나 반영 횟수가 바뀌면 실패한다', () => {
  confirmed(good, 2, expected, 1);
  for (const change of [
    { acks: 1 },
    { count: 2 },
    { taskWrites: 1 },
    { writes: 2 },
    { writes: 0 },
    { posts: [reply, reply] },
    { posts: [{ ...reply, channel: 'USER' }] },
    { posts: [{ ...reply, thread_ts: 'two' }] },
    { posts: [{ ...reply, text: '미확인' }] },
  ])
    assert.throws(() => confirmed({ ...good, ...change }, 2, expected, 1));
});
