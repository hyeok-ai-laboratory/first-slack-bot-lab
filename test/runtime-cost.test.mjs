import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { initial, evaluate, receiver, eventTime } from '../experiments/170/gate.mjs';
import { plan } from '../experiments/170/check.mjs';

const now = Date.parse('2030-12-31T14:59:59.000Z');
const data = plan(now),
  raw = JSON.stringify(data);
test('운영 시각과 정리 시각은 구분하고 월 전환과 시계 역행을 검사한다', () => {
  assert.equal(evaluate(raw, initial(), now - 2).plan, null);
  const admitted = evaluate(raw, initial(), now);
  assert(admitted.plan);
  assert.equal(evaluate(raw, admitted, now + 1000).plan, admitted.plan);
  assert.equal(evaluate(raw, admitted, Date.parse(data.stop) - 1).plan, admitted.plan);
  assert.equal(evaluate(raw, admitted, Date.parse(data.stop)).plan, null);
  const reversed = evaluate(raw, admitted, now - 1);
  assert.equal(reversed.blocked, now);
  assert.equal(evaluate(raw, reversed, now + 1).plan, null);
});
test('이탈 후 과거 입력과 다른 유효 자료까지 중단하고 이후 재확인만 허용한다', () => {
  const first = evaluate(raw, initial(), now);
  for (const edit of [
    (d) => d.balanceKrw--,
    (d) => (d.freeTermsVerified = false),
    (d) => (d.noPaidConversion = false),
    (d) => (d.llm = 'paid'),
    (d) => (d.expiresAt = d.stop),
    (d) => (d.monthly['2031-01'].storage.covered = false),
    (d) => d.monthly['2031-01'].existingKrw++,
    (d) => d.balanceKrw++,
  ]) {
    const changed = structuredClone(data);
    edit(changed);
    const paused = evaluate(JSON.stringify(changed), first, now + 1);
    assert.equal(paused.plan, null);
    assert.equal(evaluate(raw, paused, now + 2).plan, null);
    assert.equal(evaluate(JSON.stringify(plan(now + 4)), paused, now + 4).plan, null);
    assert(evaluate(JSON.stringify(plan(now + 5)), paused, now + 5).plan);
  }
});
test('재기동과 비용 변경 뒤에도 기존 처리 권한과 지연 승인을 재사용하지 않는다', () => {
  const dir = mkdtempSync(join(tmpdir(), 'runtime-'));
  try {
    const path = join(dir, 'credit.json'),
      state = join(dir, 'runtime-state.json');
    writeFileSync(state, JSON.stringify(initial()));
    writeFileSync(path, raw);
    let time = now;
    const stamp = () => String(Math.floor(time / 1000)) + '.000001';
    const original = stamp();
    const guard = receiver(dir, () => time);
    const epoch = guard(original);
    assert(epoch);
    for (const bad of [null, 'x', '1000000000.000000', '9999999999.000000'])
      assert.equal(guard(bad), null);
    rmSync(path);
    assert.equal(guard(undefined, epoch), null);
    assert(!readFileSync(state, 'utf8').includes('balance'));
    writeFileSync(path, raw);
    const restarted = receiver(dir, () => time);
    assert.equal(restarted(original), null);
    time += 1000;
    writeFileSync(path, JSON.stringify(plan(time)));
    assert.equal(restarted(original), null);
    assert.equal(restarted(undefined, epoch), null);
    assert(restarted(stamp()));
    writeFileSync(state, '{}');
    assert.equal(restarted(stamp()), null);
    writeFileSync(state, JSON.stringify(initial()));
    assert.equal(restarted(stamp()), null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
test('예약은 도래 시각과 수신 시각 중 앞선 값만 사용하고 승인에는 대체 시각을 주지 않는다', () => {
  const received = new Date(now);
  const row = { received, intent: 'notify', id: 'due:1', command: { due: now - 500 } };
  assert.equal(eventTime(row), ((now - 500) / 1000).toFixed(3) + '000');
  assert.equal(eventTime({ ...row, intent: 'approve' }), null);
  assert.equal(eventTime({ ...row, id: 'EvA' }), null);
  assert.equal(eventTime({ ...row, command: null }), null);
  for (const intent of ['urgent', 'recovery']) {
    assert.equal(
      eventTime({ received, intent, id: intent + ':1' }),
      (now / 1000).toFixed(3) + '000',
    );
  }
});
