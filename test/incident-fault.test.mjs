import assert from 'node:assert/strict';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { loseFirstUrgent } from '../experiments/101/fault.mjs';
test('첫 긴급 요청을 기록한 뒤 해당 응답만 끊는다', () => {
  const posts = [];
  const post = runInNewContext(loseFirstUrgent('(body,res)=>{posts.push(body); return true;}'), {
    posts,
  });
  const res = { destroy: () => false };
  const results = ['켜기', '긴급 · 장애', '긴급 · 장애', '복구 · 정상'].map((text) =>
    post({ text }, res),
  );
  assert.deepEqual(results, [true, false, true, true]);
  assert.equal(posts.length, 4);
});
test('기록 위치가 달라지면 주입하지 않는다', () => {
  for (const s of ['', 'posts.push(body);posts.push(body);'])
    assert.throws(() => loseFirstUrgent(s), /one mock/);
});
