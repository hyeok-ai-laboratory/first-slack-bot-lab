import assert from 'node:assert/strict';
import test from 'node:test';
import { validateStates } from '../experiments/189/check.mjs';

test('승인 합계가 같아도 선택한 요청자나 소유 스레드가 달라지면 실패한다', () => {
  const roots = Array.from({ length: 6 }, (_, i) => ({ ts: String(i) }));
  const states = ['held', 'revision_requested', 'rejected', 'applied', 'stale', 'stale'];
  const rows = states.map((state, i) => ({ state, thread: roots[i].ts, owner: true }));
  validateStates(roots, rows.toReversed(), states);
  for (const change of [
    (r) => {
      [r[3].state, r[4].state] = [r[4].state, r[3].state];
    },
    (r) => (r[3].owner = false),
    (r) => (r[1].thread = r[0].thread),
    (r) => r.pop(),
  ]) {
    const copy = structuredClone(rows);
    change(copy);
    assert.throws(() => validateStates(roots, copy, states));
  }
});
