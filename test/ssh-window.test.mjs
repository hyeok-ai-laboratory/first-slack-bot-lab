import test from 'node:test';
import assert from 'node:assert/strict';
import { check } from '../experiments/138/check.mjs';

test('SSH에 표시한 관찰 결과와 DB 상태, 수동 복구와 시간 조건을 구분한다', () => {
  const row = {
    receiver: 'collecting',
    outcome: 'ready',
    run_samples: '2',
    overlap_seconds: '59',
    timely: true,
    sampled_24h: false,
  };
  const line =
    'window_pending revision=1 receiver=collecting collection=ready timely=true samples=2 overlap_seconds=59';
  check(line, row, 2, 'ready');
  for (const delta of [
    { receiver: 'offline' },
    { sampled_24h: true },
    { timely: false },
    { run_samples: '1' },
    { overlap_seconds: '60' },
    { outcome: 'invalid' },
  ])
    assert.throws(() => check(line, { ...row, ...delta }, 2, 'ready'));
  for (const changed of [
    line + ' extra',
    line.replace('revision=1', 'revision=2'),
    line.replace('pending', 'met'),
  ])
    assert.throws(() => check(changed, row, 2, 'ready'));
  assert.throws(() =>
    check(line.replace('samples=2', 'samples=0'), { ...row, run_samples: '0' }, 0, 'ready'),
  );
});
