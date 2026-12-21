import assert from 'node:assert/strict';
import test from 'node:test';
import { roots, questions } from '../experiments/165/batch.mjs';
import { group, follow, checkActors } from '../experiments/187/actors.mjs';

test('후속 질문 순서가 달라도 최초 요청자의 스레드와 일치해야 한다', () => {
  const first = group(roots());
  const next = follow(first, questions(first));
  assert.deepEqual(
    next.map((e) => e.i),
    [5, 4, 3, 2, 1, 0],
  );
  assert.throws(() => follow(first, [{ thread: 'other' }]));
  assert.throws(() => group(first.slice(1)));
});

test('같은 인원수로 요청자를 맞바꾸거나 스레드나 접수가 누락된 경우를 구별한다', () => {
  const first = group(roots());
  const events = [...first, ...follow(first, questions(first))];
  const rows = events
    .map((e) => ({
      id: 'Ev' + e.id,
      thread: e.thread ?? e.ts,
      actor: e.i === 0 ? 'ULABUSER' : 'ULAB' + (e.i + 1),
    }))
    .reverse();
  checkActors(events, rows);
  for (const change of [
    (r) => {
      [r[0].actor, r[1].actor] = [r[1].actor, r[0].actor];
    },
    (r) => (r[7].thread = r[8].thread),
    (r) => (r[0].id = r[1].id),
    (r) => r.pop(),
  ]) {
    const copy = structuredClone(rows);
    change(copy);
    assert.throws(() => checkActors(events, copy));
  }
  assert.throws(() =>
    checkActors(
      events.map((e) => ({ ...e, i: 0 })),
      rows,
    ),
  );
});
