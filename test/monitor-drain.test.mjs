import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { track } from '../experiments/236/drain.mjs';
import { trial } from '../experiments/236/smoke.mjs';
test('감시기 전용 풀의 마지막 연결이 끝나야 DB 종료 단계에 진입한다', async () => {
  await trial(false);
  await trial(true);
});
test('연결이 없는 풀의 정상 종료와 실제 종료 오류를 구분한다', async () => {
  const pool = new EventEmitter();
  pool.end = async () => {};
  await track(pool)();
  const failed = new EventEmitter();
  failed.end = async () => {
    throw Error('close failed');
  };
  await assert.rejects(track(failed)(), /close failed/);
});
