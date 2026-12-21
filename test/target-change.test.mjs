import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sample, clock } from '../experiments/163/sample.mjs';
import { initial } from '../experiments/170/gate.mjs';
import { pin } from '../experiments/181/binding.mjs';
import { guard } from '../experiments/186/guard.mjs';
import { watch } from '../experiments/183/watch.mjs';

for (const key of ['team', 'pin', 'idle', 'stopping'])
  test('비용이 유지돼도 실행 중 대상 변경을 차단한다 ' + key, async (t) => {
    const d = mkdtempSync(join(tmpdir(), 'change-'));
    t.after(() => rmSync(d, { recursive: true, force: true }));
    const input = sample(),
      now = () => Date.parse(input.observe) + 10;
    const raw = JSON.stringify(input);
    writeFileSync(join(d, 'credit.json'), raw);
    writeFileSync(join(d, 'runtime-state.json'), JSON.stringify(initial()));
    let target = 'fixture-A';
    const original = pin(
      () => raw,
      () => target,
      () => clock,
    );
    let token = original;
    const make = () =>
      guard(
        d,
        () => target,
        () => token,
        now,
      );
    const worker = make(),
      supervisor = make();
    const old = worker.check();
    assert.ok(old);
    let stops = 0,
      pauses = 0;
    const observer = watch(
      d,
      old,
      {
        stop: async () => ++stops === 1,
        pause: async () => ++pauses === 1,
        current: supervisor.current,
      },
      now,
    );
    assert.equal(observer.poll(), undefined);
    if (key === 'pin') token += ' ';
    else target = 'fixture-B';
    if (key === 'stopping') {
      const done = observer.poll();
      target = 'fixture-A';
      assert.equal(worker.check(undefined, old), null);
      assert.equal(await done, true);
    } else if (key !== 'idle') {
      assert.equal(worker.check(undefined, old), null);
      token = original;
      target = 'fixture-A';
      assert.equal(make().check(), null);
    }
    assert.equal(await observer.poll(), true);
    assert.deepEqual([stops, pauses], [1, 1]);
    target = 'fixture-A';
    assert.equal(make().check(), null);
  });
