import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sample } from '../experiments/163/sample.mjs';
import { initial, evaluate } from '../experiments/170/gate.mjs';
import { current, observation, wrap } from '../experiments/202/observe.mjs';

test('관찰 조회는 기존 수신기 기록과 시각을 검사하고 기록을 고치지 않는다', (t) => {
  const home = mkdtempSync(join(tmpdir(), 'observe-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const credit = join(home, 'credit.json');
  const state = join(home, 'runtime-state.json');
  const d = sample();
  const now = Date.parse(d.observe);
  const raw = JSON.stringify(d);
  const journal = evaluate(raw, initial(), now);
  assert.ok(journal.plan);
  writeFileSync(credit, raw);
  assert.equal(
    current(home, () => now),
    null,
  );
  writeFileSync(state, JSON.stringify(initial()));
  assert.equal(
    current(home, () => now),
    null,
  );
  writeFileSync(state, JSON.stringify(journal));
  assert.equal(
    current(home, () => now + 1),
    journal.plan,
  );
  assert.equal(
    current(home, () => now - 1),
    null,
  );
  assert.equal(
    current(home, () => Date.parse(d.stop)),
    null,
  );
  writeFileSync(credit, raw + ' ');
  assert.equal(
    current(home, () => now + 1),
    null,
  );
  assert.equal(readFileSync(state, 'utf8'), JSON.stringify(journal));
});

test('SSH 조회는 대상과 버전을 검사하고 허용된 지문과 명령만 받는다', () => {
  const sql = observation('observe 7', null);
  assert.match(sql, /c.revision <> 7/);
  assert.match(sql, /w.scope=c.scope/);
  assert.match(sql, /j.scope=c.scope/);
  assert.match(sql, /cost_observation\(null\)/);
  assert.match(sql, /approval_guard_ready/);
  for (const cmd of ['observe 0', 'observe 01', 'pause 1', 'observe 1\n', 'observe 1;'])
    assert.throws(() => observation(cmd, null));
  for (const value of [undefined, [], ['a'.repeat(64)], 'A'.repeat(64), 'a'.repeat(63) + "'"])
    assert.throws(() => observation('observe 1', value));
});

test('고정 명령의 조회나 출력 위치가 바뀌면 중단한다', () => {
  const call = 'sql = query(command);';
  const result = 'const { line, code } = report(result.stdout, command);';
  for (const s of [call, result, call + call + result, call + result + result])
    assert.throws(() => wrap(s));
  assert.match(wrap(call + result), /digest!==current/);
});
