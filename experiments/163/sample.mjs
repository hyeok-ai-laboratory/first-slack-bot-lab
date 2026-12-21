import assert from 'node:assert/strict';
import { assess } from './check.mjs';

// Fictional upper bounds, not a GCP price quote.
export const clock = Date.parse('2030-12-30T00:00:00.000Z');
export function sample() {
  const line = (upperKrw) => ({ upperKrw, covered: true });
  const monthly = () => ({
    existingKrw: 60000,
    compute: line(30000),
    storage: line(5000),
    network: line(4000),
    other: line(1000),
  });
  return {
    targetVerified: true,
    newCreditVerified: true,
    noPaidConversion: true,
    freeTermsVerified: true,
    llm: 'off',
    balanceKrw: 90000,
    reservedKrw: 10000,
    checkedAt: '2030-12-29T23:59:00.000Z',
    validUntil: '2031-01-01T15:00:00.000Z',
    expiresAt: '2031-01-02T00:00:00.000Z',
    start: '2030-12-31T12:00:00.000Z',
    observe: '2030-12-31T13:00:00.000Z',
    stop: '2031-01-01T13:00:00.000Z',
    end: '2031-01-01T14:00:00.000Z',
    monthly: { '2030-12': monthly(), '2031-01': monthly() },
  };
}
if (import.meta.main) {
  const cases = [
    ['within-input-bounds', () => {}],
    ['credit-insufficient', (d) => d.reservedKrw++],
    ['expires-too-soon', (d) => (d.expiresAt = d.end)],
    ['unverified-cost', (d) => (d.monthly['2031-01'].network.covered = false)],
    ['unverified-terms', (d) => (d.noPaidConversion = false)],
    ['monthly-limit', (d) => d.monthly['2030-12'].existingKrw++],
  ];
  let simple = 0,
    full = 0;
  for (const [expected, edit] of cases) {
    const data = sample();
    edit(data);
    if (
      Object.values(data.monthly).every(
        (m) =>
          m.existingKrw +
            m.compute.upperKrw +
            m.network.upperKrw +
            m.storage.upperKrw +
            m.other.upperKrw <=
          100000,
      )
    )
      simple++;
    const verdict = assess(data, clock);
    assert.equal(verdict, expected);
    if (verdict === 'within-input-bounds') full++;
  }
  assert.deepEqual([simple, full], [5, 1]);
  console.log('synthetic only: monthly 5/6, combined 1/6, no deployment');
}
