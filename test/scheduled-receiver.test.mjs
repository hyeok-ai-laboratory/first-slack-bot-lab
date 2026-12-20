import assert from 'node:assert/strict';
import test from 'node:test';
import { checkWindow } from '../experiments/78/check.mjs';
import { mentions } from '../experiments/74/events.mjs';
const rows = [0, 1, 0].map((writes, i) => ({
  scheduled: true,
  connected: true,
  generation: '2',
  posts: 0,
  writes,
  observed: new Date(59000 + i * 60000),
}));
test('동일 수신기에서 예약 기록 세 건이 미확인 쓰기 전후로 남아야 한다', () => {
  checkWindow(rows);
  assert.throws(() => checkWindow(rows.slice(1)));
  for (const change of [
    { scheduled: false },
    { connected: false },
    { generation: '3' },
    { posts: 1 },
    { writes: 0 },
    { observed: new Date(121000) },
    { observed: new Date(102000) },
  ]) {
    assert.throws(() => checkWindow([rows[0], { ...rows[1], ...change }, rows[2]]));
  }
});

test('재전달 후 중복 회신 또는 다른 스레드와 수신처의 회신을 거부한다', async () => {
  const pool = { query: async () => ({ rowCount: 1 }) };
  const post = { text: '제안', channel: 'CLABONLY', thread_ts: '1700000011.000001' };
  for (const rows of [
    [post, post],
    [{ ...post, thread_ts: 'other' }],
    [{ ...post, channel: 'OTHER' }],
  ]) {
    const ask = mentions(pool, async ({ events }) => {
      if (events) {
        assert.equal(events.length, 2);
        assert.deepEqual(events[0], events[1]);
        return;
      }
      return { count: rows.length, posts: rows };
    });
    await assert.rejects(ask('업무 등록 가상점검', /제안/), assert.AssertionError);
  }
});
