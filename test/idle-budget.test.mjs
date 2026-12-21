import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, writeFileSync, rmSync, unlinkSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sample } from '../experiments/163/sample.mjs';
import { evaluate, initial } from '../experiments/170/gate.mjs';
import { watch, startIfCurrent } from '../experiments/183/watch.mjs';

function setup(t) {
  const home = mkdtempSync(join(tmpdir(), 'idle-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const cost = sample(),
    raw = JSON.stringify(cost);
  const active = Date.parse(cost.observe) + 100;
  const state = evaluate(raw, initial(), active);
  const file = join(home, 'credit.json');
  const path = join(home, 'runtime-state.json');
  writeFileSync(path, JSON.stringify(state));
  writeFileSync(file, raw);
  return { home, file, path, active, end: Date.parse(cost.stop), raw, expected: state.plan };
}

test('동시 관찰과 종료 중 자료 복원에도 중지와 승인 회수는 한 번씩만 실행한다', async (t) => {
  const f = setup(t);
  let stops = 0,
    pauses = 0;
  const w = watch(
    f.home,
    f.expected,
    {
      stop: async () => {
        stops++;
        writeFileSync(f.file, f.raw);
        assert.equal(
          startIfCurrent(
            f.home,
            () => true,
            () => f.active,
          ),
          null,
        );
        return true;
      },
      pause: () => {
        pauses++;
        return true;
      },
    },
    () => f.active,
  );
  assert.equal(w.poll(), undefined);
  unlinkSync(f.file);
  const first = w.poll();
  assert.equal(first, w.poll());
  assert.equal(await first, true);
  assert.equal(await w.wait(), true);
  assert.deepEqual([stops, pauses], [1, 1]);
  assert.equal(
    startIfCurrent(
      f.home,
      () => true,
      () => f.active,
    ),
    null,
  );
  assert.equal(JSON.parse(readFileSync(f.path, 'utf8')).plan, null);
});

test('중지 시각과 시계 역행을 감지하면 새 메시지 없이 종료한다', async (t) => {
  for (const now of [(f) => f.end, (f) => f.active - 1]) {
    const f = setup(t);
    assert.equal(
      await watch(f.home, f.expected, { stop: () => true, pause: () => true }, () => now(f)).poll(),
      true,
    );
  }
});

test('프로세스 종료나 승인 중지 중 하나만 실패해도 새 기동을 차단한다', async (t) => {
  for (const fail of ['stop', 'pause', 'conflict', 'failed']) {
    const f = setup(t);
    const calls = [];
    const operation = (key) => () => {
      calls.push(key);
      if (fail === key) throw Error('synthetic');
      return !(key === 'pause' && fail === 'conflict') && !(key === 'stop' && fail === 'failed');
    };
    const w = watch(
      f.home,
      f.expected,
      { stop: operation('stop'), pause: operation('pause') },
      () => f.active,
    );
    unlinkSync(f.file);
    await assert.rejects(w.poll(), /unconfirmed/);
    assert.deepEqual(calls.sort(), ['pause', 'stop']);
    writeFileSync(f.file, f.raw);
    writeFileSync(f.path, JSON.stringify(initial()));
    assert.equal(
      startIfCurrent(
        f.home,
        () => true,
        () => f.active,
      ),
      null,
    );
  }
});

test('읽기 전용 비용 경로가 따로 있어도 중단 기록만 상태 경로에 갱신한다', async (t) => {
  const state = setup(t);
  const input = setup(t);
  const clock = () => state.active;
  const w = watch(
    state.home,
    state.expected,
    { creditDir: input.home, stop: () => true, pause: () => true },
    clock,
  );
  assert.equal(w.poll(), undefined);
  unlinkSync(input.file);
  assert.equal(await w.poll(), true);
  writeFileSync(input.file, input.raw);
  assert.equal(
    startIfCurrent(state.home, () => true, clock, input.home),
    null,
  );
  assert.equal(readFileSync(input.file, 'utf8'), input.raw);
  assert.equal(JSON.parse(readFileSync(input.path, 'utf8')).plan, input.expected);
});
