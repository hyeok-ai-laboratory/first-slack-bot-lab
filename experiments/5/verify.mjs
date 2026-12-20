import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Only the four synthetic columns are needed. Ignore neither extra rows nor extra fields.
const [before, after, ...extra] = JSON.parse(readFileSync(0, 'utf8'));
assert.equal(extra.length, 0);
const confirmed = { 이름: '가상 회의록 A', 확정: '__YES__', 버전: 1, 결정: 'A → 진행' };
const draft = { 이름: '가상 회의록 B', 확정: '__NO__', 버전: 1, 결정: 'B → 진행' };
assert.deepEqual(before, [confirmed, draft]);
assert.deepEqual(after, [confirmed, { ...draft, 버전: 2, 결정: 'B → 완료' }]);
console.log('최초 2/2 일치, 재조회 2/2 일치, 확정본 변경 0건');
