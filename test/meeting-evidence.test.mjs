import test from 'node:test';
import assert from 'node:assert/strict';
import flow from '../workflows/meeting-evidence.json' with { type: 'json' };
import { fixture, evaluateBatch } from '../experiments/4/scenario.mjs';

const [start, sample, filter] = flow.nodes;
const expected = [
  {
    task: 'A',
    result: 'proposal',
    before: '대기',
    after: '진행',
    citations: [{ source: 'note-A', revision: 2, line: 1, quote: 'A → 진행' }],
  },
  { task: 'D', result: 'conflict' },
];

test('내보낸 두 Code 노드가 동일한 가상 자료에서 A만 제안하고 D를 격리한다', () => {
  assert.equal(flow.active, false);
  assert.equal(flow.connections[start.name].main[0][0].node, sample.name);
  assert.equal(flow.connections[sample.name].main[0][0].node, filter.name);
  assert.ok(sample.parameters.jsCode.startsWith(fixture.toString()));
  assert.ok(filter.parameters.jsCode.startsWith(evaluateBatch.toString()));
  const items = new Function(sample.parameters.jsCode)();
  const run = new Function('$input', filter.parameters.jsCode);
  assert.deepEqual(run({ all: () => items }), [{ json: { outcomes: expected } }]);
  assert.throws(() => run({ all: () => [...items, ...items] }), /단일 묶음/);
});

test('확정만 검사한 비교군은 중복 제거와 무변경 제외 후에도 네 건을 잘못 제안한다', () => {
  const { notes, decisions, tasks } = fixture();
  const proposals = new Set(
    decisions
      .filter(
        (d) =>
          notes.some((n) => n.id === d.source && n.confirmed) &&
          tasks.some((t) => t.id === d.task && t.status !== d.next),
      )
      .map((d) => d.task + ' ' + d.next),
  );
  assert.deepEqual([...proposals].sort(), ['A 진행', 'C 완료', 'D 완료', 'D 진행', 'E 진행']);
});

test('순서가 바뀌거나 같은 결정을 반복해도 결과가 유지된다', () => {
  const batch = fixture();
  batch.decisions.push(...batch.decisions);
  for (const rows of Object.values(batch)) rows.reverse();
  assert.deepEqual(evaluateBatch(batch), expected);
});

test('현 상태 유지와 변경이 충돌하면 변경을 제안하지 않는다', () => {
  const batch = fixture();
  batch.notes[0].lines.push('A → 대기');
  batch.decisions.push({ ...batch.decisions[0], next: '대기' });
  assert.deepEqual(evaluateBatch(batch), [{ task: 'A', result: 'conflict' }, expected[1]]);
});

test('중복 문서나 업무 식별자는 묶음 전체를 중단한다', () => {
  for (const field of ['notes', 'tasks']) {
    const batch = fixture();
    batch[field].push({ ...batch[field][0] });
    assert.throws(() => evaluateBatch(batch), /중복/);
  }
});

test('문자열 확정값, 부분 인용, 없는 업무, 누락된 버전은 제안하지 않는다', () => {
  for (const patch of [
    { confirmed: 'true' },
    { lines: ['A → 진행 취소'] },
    { revision: undefined },
  ]) {
    const batch = fixture();
    Object.assign(batch.notes[0], patch);
    assert.deepEqual(evaluateBatch(batch), [expected[1]]);
  }
  const batch = fixture();
  batch.tasks.shift();
  assert.deepEqual(evaluateBatch(batch), [expected[1]]);
});
