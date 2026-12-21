import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, rmSync, writeFileSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sample, clock } from '../experiments/163/sample.mjs';
import { initial, receiver } from '../experiments/170/gate.mjs';
import { bound, pin, ready } from '../experiments/181/binding.mjs';

function setup(t) {
  const plan = sample();
  const readCost = () => JSON.stringify(plan);
  let reads = 0;
  const readTeam = () => {
    reads++;
    return 'synthetic';
  };
  let token = pin(readCost, readTeam, () => clock);
  reads = 0;
  let time = Date.parse(plan.observe);
  const dir = mkdtempSync(join(tmpdir(), 'launch-test-'));
  const settings = mkdtempSync(join(tmpdir(), 'schedule-test-'));
  t.after(() => {
    for (const p of [dir, settings]) rmSync(p, { recursive: true, force: true });
  });
  const file = join(settings, 'credit.json');
  const state = join(dir, 'runtime-state.json');
  writeFileSync(file, readCost());
  writeFileSync(state, JSON.stringify(initial()));
  const inputs = () => ({
    readTeam,
    readPin: () => token,
    runtime: receiver(dir, () => time, settings),
  });
  return {
    plan,
    readCost,
    file,
    state,
    inputs,
    reads: () => reads,
    change: () => {
      token += ' ';
    },
    expire: () => {
      time = Date.parse(plan.stop);
    },
  };
}

test('가상 기동 대조값을 만들 때 월 한도와 운영 시각을 팀 설정보다 먼저 확인한다', () => {
  let reads = 0;
  const d = sample();
  const make = () =>
    pin(
      () => JSON.stringify(d),
      () => {
        reads++;
        return 'synthetic';
      },
      () => clock,
    );
  d.monthly['2030-12'].existingKrw++;
  assert.throws(make);
  assert.equal(reads, 0);
  d.monthly['2030-12'].existingKrw--;
  assert.doesNotMatch(make(), /synthetic|balanceKrw/);
  assert.throws(() =>
    pin(
      () => JSON.stringify(d),
      () => String(++reads),
      () => clock,
    ),
  );
});

test('비용 자료 또는 기록이 사라진 뒤 같은 대조값을 복원해도 재기동을 차단한다', (t) => {
  const f = setup(t);
  assert.equal(bound(f.inputs())(), 'synthetic');
  const count = f.reads();
  unlinkSync(f.file);
  assert.throws(() => bound(f.inputs())());
  writeFileSync(f.file, f.readCost());
  assert.throws(() => bound(f.inputs())());
  unlinkSync(f.state);
  assert.throws(() => bound(f.inputs())());
  assert.equal(f.reads(), count);
});

test('읽기 중 대상 대조값이 바뀌면 후속 요청을 내보내지 않는다', async (t) => {
  const f = setup(t);
  let sent = 0;
  const result = await ready(
    f.inputs(),
    async (team, send) => {
      await send('first');
      f.change();
      await send('second');
      return { ok: true, stage: 'readable' };
    },
    async () => {
      sent++;
    },
  );
  assert.equal(result, false);
  assert.equal(sent, 1);
});

test('마지막 읽기가 성공하더라도 운영 시간이 끝나면 기동을 거절한다', async (t) => {
  const f = setup(t);
  const inspect = async (team, send) => {
    await send('read');
    return { ok: true, stage: 'readable' };
  };
  assert.equal(await ready(f.inputs(), inspect, async () => {}), true);
  assert.equal(await ready(f.inputs(), inspect, async () => f.expire()), false);
});
