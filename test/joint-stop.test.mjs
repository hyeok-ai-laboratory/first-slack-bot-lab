import assert from 'node:assert/strict';
import test from 'node:test';
import { both } from '../experiments/193/stop.mjs';

test('업무 중지와 모델 회수 중 한쪽이 실패해도 두 동작을 모두 시도하고 종료 미확인으로 남긴다', async () => {
  for (const a of [true, false, 'error'])
    for (const b of [true, false, 'error']) {
      const calls = [0, 0];
      const pause = () => {
        calls[0]++;
        if (a === 'error') throw Error();
        return a;
      };
      const revoke = async () => {
        calls[1]++;
        if (b === 'error') throw Error();
        return b;
      };
      assert.equal(await both(pause, revoke), a === true && b === true);
      assert.deepEqual(calls, [1, 1]);
    }
});
