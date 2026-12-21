import assert from 'node:assert/strict';
import test from 'node:test';
import { audit } from '../experiments/167/check.mjs';
import { sample, clock } from '../experiments/163/sample.mjs';

function scenario() {
  const data = sample();
  const state = {
    time: clock,
    team: 'fixture',
    cost: JSON.stringify(data),
    reads: 0,
    calls: 0,
    loads: 0,
  };
  const opts = {
    readCost: () => state.cost,
    readTeam: () => {
      state.reads++;
      return state.team;
    },
    now: () => state.time,
    send: () => {
      state.calls++;
    },
    loadInspector: async () => {
      state.loads++;
      return async (_, request) => {
        try {
          await request();
          await request();
          return { ok: true, stage: 'readable' };
        } catch {
          return { ok: false, stage: 'channel' };
        }
      };
    },
  };
  return { state, opts };
}

test('비용 대조 거부 시 수신기 준비와 팀 설정 접근 및 요청은 모두 없다', async () => {
  for (const bad of [
    '',
    null,
    '{}',
    'invalid',
    JSON.stringify({ ...sample(), noPaidConversion: false }),
  ]) {
    const { state, opts } = scenario();
    state.cost = bad;
    assert.equal(await audit(opts), 'cost');
    assert.deepEqual([state.loads, state.reads, state.calls], [0, 0, 0]);
  }
});
test('수신기 로드 중 상태 변경 시 팀 설정을 열지 않는다', async () => {
  const { state, opts } = scenario();
  const original = opts.loadInspector;
  opts.loadInspector = async () => {
    state.cost += ' ';
    return original();
  };
  assert.equal(await audit(opts), 'cost');
  assert.deepEqual([state.reads, state.calls], [0, 0]);
});
test('자료 변경과 시간 경과를 다음 조회 및 마지막 응답 직후 확인한다', async () => {
  for (const step of [1, 2])
    for (const change of [
      (s) => (s.team += 'x'),
      (s) => (s.cost += ' '),
      (s) => (s.time = Date.parse(sample().start) + 1),
    ]) {
      const { state, opts } = scenario();
      opts.send = () => {
        if (++state.calls === step) change(state);
      };
      assert.equal(await audit(opts), 'changed');
      assert.equal(state.calls, step);
    }
});
test('입력 오류와 알 수 없는 결과는 단계 이름 외에 노출하지 않는다', async () => {
  for (const [fn, stage] of [
    ['readCost', 'cost'],
    ['readTeam', 'settings'],
    ['loadInspector', 'receiver'],
  ]) {
    const { opts } = scenario();
    opts[fn] = () => {
      throw Error('synthetic-private');
    };
    assert.equal(await audit(opts), stage);
  }
  const { opts } = scenario();
  assert.equal(await audit(opts), 'readable-only');
  opts.loadInspector = async () => async () => ({ ok: true, stage: 'synthetic-private' });
  assert.equal(await audit(opts), 'unavailable');
});
