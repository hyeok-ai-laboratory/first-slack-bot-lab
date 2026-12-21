import { readFileSync } from 'node:fs';

// Arithmetic only. Never contact a billing service, create resources or start n8n.
const hour = 3600000;
const object = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const exact = (v, keys) =>
  object(v) && Object.keys(v).length === keys.length && keys.every((k) => Object.hasOwn(v, k));
const won = (v) => Number.isSafeInteger(v) && v >= 0;
function instant(value) {
  if (typeof value !== 'string' || !/^20\d\d-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value))
    return NaN;
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString() === value ? time : NaN;
}
function months(start, end) {
  const from = new Date(start + 9 * hour);
  let next = Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), 1);
  const keys = [];
  while (next < end + 9 * hour) {
    const d = new Date(next);
    keys.push(d.toISOString().slice(0, 7));
    next = d.setUTCMonth(d.getUTCMonth() + 1);
  }
  return keys;
}

export function assess(data, now = Date.now()) {
  if (
    !exact(data, [
      'targetVerified',
      'newCreditVerified',
      'noPaidConversion',
      'freeTermsVerified',
      'llm',
      'balanceKrw',
      'reservedKrw',
      'checkedAt',
      'validUntil',
      'expiresAt',
      'start',
      'observe',
      'stop',
      'end',
      'monthly',
    ])
  )
    return 'missing-or-invalid';
  if (
    ![
      data.targetVerified,
      data.newCreditVerified,
      data.noPaidConversion,
      data.freeTermsVerified,
    ].every((v) => v === true) ||
    !['off', 'free-only'].includes(data.llm)
  )
    return 'unverified-terms';
  const [checked, valid, expires, start, observe, stop, end] = [
    data.checkedAt,
    data.validUntil,
    data.expiresAt,
    data.start,
    data.observe,
    data.stop,
    data.end,
  ].map(instant);
  if (
    ![checked, valid, expires, start, observe, stop, end, now].every(Number.isSafeInteger) ||
    checked > now ||
    now >= valid ||
    start < now ||
    valid < end ||
    observe < start ||
    stop - observe < 24 * hour ||
    end < stop
  )
    return 'invalid-window';
  if (expires <= end) return 'expires-too-soon';
  if (!won(data.balanceKrw) || !won(data.reservedKrw) || data.balanceKrw <= data.reservedKrw)
    return 'credit-insufficient';
  const required = months(start, end);
  if (!exact(data.monthly, required)) return 'incomplete-months';
  let remaining = data.balanceKrw - data.reservedKrw;
  const items = ['compute', 'storage', 'network', 'other'];
  for (const key of required) {
    const row = data.monthly[key];
    if (!exact(row, ['existingKrw', ...items]) || !won(row.existingKrw))
      return 'missing-or-invalid';
    let room = 100000 - row.existingKrw;
    for (const name of items) {
      const item = row[name];
      if (!exact(item, ['covered', 'upperKrw']) || item.covered !== true || !won(item.upperKrw))
        return 'unverified-cost';
      if (item.upperKrw > room) return 'monthly-limit';
      if (item.upperKrw > remaining) return 'credit-insufficient';
      room -= item.upperKrw;
      remaining -= item.upperKrw;
    }
  }
  return 'within-input-bounds';
}
// Accepted keys and string values have no spaces or escapes. An exact round trip
// also rejects duplicate keys and numbers that JSON.parse would silently round.
export function inspect(raw, now = Date.now()) {
  try {
    const data = JSON.parse(raw);
    if (JSON.stringify(data) !== raw.replace(/[ \r\n\t]/g, '')) return 'missing-or-invalid';
    return assess(data, now);
  } catch {
    return 'missing-or-invalid';
  }
}
if (import.meta.main) {
  let result = 'missing-or-invalid';
  try {
    if (process.argv.length === 2 && !process.stdin.isTTY)
      result = inspect(readFileSync(0, 'utf8'));
  } catch {
    // Input may contain private billing details. Never echo parse errors.
  }
  console.log(result);
  if (result !== 'within-input-bounds') process.exitCode = 1;
}
