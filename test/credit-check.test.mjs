import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { assess, inspect } from '../experiments/163/check.mjs';
import { sample, clock } from '../experiments/163/sample.mjs';

const check = (edit) => {
  const d = sample();
  edit(d);
  return assess(d, clock);
};
const ok = 'within-input-bounds';

test('확인 자료가 없거나 가상 문자열을 넣어도 원문과 예외를 출력하지 않는다', () => {
  for (const input of ['', '{"sample":"synthetic-private"}', 'not-json-synthetic-private']) {
    const r = spawnSync(
      process.execPath,
      [fileURLToPath(new URL('../experiments/163/check.mjs', import.meta.url))],
      { input, encoding: 'utf8' },
    );
    assert.equal(r.status, 1);
    assert.equal(r.stdout, 'missing-or-invalid\n');
    assert.equal(r.stderr, '');
  }
});
test('반드시 확인된 신규 크레딧과 무료 조건, 비유료 모델 정책만 사용한다', () => {
  for (const key of Object.keys(sample()))
    assert.notEqual(
      check((d) => delete d[key]),
      ok,
    );
  for (const key of [
    'targetVerified',
    'newCreditVerified',
    'noPaidConversion',
    'freeTermsVerified',
  ]) {
    for (const v of [false, 'true', 1, null])
      assert.equal(
        check((d) => (d[key] = v)),
        'unverified-terms',
      );
  }
  assert.equal(
    check((d) => (d.llm = 'free-only')),
    ok,
  );
  assert.equal(
    check((d) => (d.llm = 'paid')),
    'unverified-terms',
  );
});
test('사용분과 미정산분, 기존 예약, 월별 상한과 두 달 전체 잔액을 대조한다', () => {
  assert.equal(assess(sample(), clock), ok);
  assert.equal(
    check((d) => d.monthly['2031-01'].existingKrw++),
    'monthly-limit',
  );
  assert.equal(
    check((d) => d.balanceKrw--),
    'credit-insufficient',
  );
  assert.equal(
    check((d) => d.reservedKrw++),
    'credit-insufficient',
  );
  for (const bad of [null, -1, 0.5, '1', Number.MAX_SAFE_INTEGER + 1, Infinity, NaN]) {
    assert.notEqual(
      check((d) => (d.balanceKrw = bad)),
      ok,
    );
    assert.notEqual(
      check((d) => (d.monthly['2030-12'].other.upperKrw = bad)),
      ok,
    );
  }
  for (const name of ['compute', 'storage', 'network', 'other']) {
    assert.equal(
      check((d) => (d.monthly['2030-12'][name].covered = false)),
      'unverified-cost',
    );
    assert.notEqual(
      check((d) => delete d.monthly['2031-01'][name]),
      ok,
    );
  }
});
test('한국 시각 월 경계와 운영 종료의 반열린 구간을 사용한다', () => {
  const d = sample();
  delete d.monthly['2030-12'];
  d.start = '2030-12-31T14:59:59.999Z';
  d.validUntil = '2031-02-02T00:00:00.000Z';
  d.observe = '2030-12-31T15:00:00.000Z';
  d.stop = d.end = '2031-01-01T15:00:00.000Z';
  assert.equal(assess(d, clock), 'incomplete-months');
  d.start = d.observe;
  assert.equal(assess(d, clock), ok);
  d.end = '2031-01-31T15:00:00.000Z';
  d.expiresAt = '2031-02-02T00:00:00.000Z';
  assert.equal(assess(d, clock), ok);
  d.end = '2031-01-31T15:00:00.001Z';
  assert.equal(assess(d, clock), 'incomplete-months');
});
test('관찰 24시간과 종료 비용까지 포함하며 만료, 미래 확인과 날짜 오류는 거절한다', () => {
  assert.equal(
    check((d) => (d.expiresAt = d.end)),
    'expires-too-soon',
  );
  assert.equal(
    check((d) => (d.expiresAt = d.stop)),
    'expires-too-soon',
  );
  for (const edit of [
    (d) => (d.checkedAt = d.start),
    (d) => (d.validUntil = d.start),
    (d) => (d.stop = '2031-01-01T12:59:59.999Z'),
    (d) => (d.end = d.observe),
    (d) => (d.start = '2030-02-30T00:00:00.000Z'),
    (d) => (d.observe = 'invalid'),
  ])
    assert.equal(check(edit), 'invalid-window');
});
test('중복 키와 원화 금액의 반올림, 관찰 도중 확인 조건 만료를 허용하지 않는다', () => {
  const raw = JSON.stringify(sample());
  assert.equal(inspect(JSON.stringify(sample(), null, 2), clock), ok);
  assert.equal(
    inspect(raw.replace('{', '{"noPaidConversion":false,'), clock),
    'missing-or-invalid',
  );
  assert.equal(inspect(raw.replace('90000', '89999.999999999999999'), clock), 'missing-or-invalid');
  assert.equal(
    check((d) => (d.validUntil = d.stop)),
    'invalid-window',
  );
});
