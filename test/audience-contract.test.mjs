import assert from 'node:assert/strict';
import test from 'node:test';
import { cases } from '../experiments/228/cases.mjs';
import { permitted } from '../experiments/228/contract.mjs';
for (const intent of ['preview', 'approve']) {
  test('가상 채널과 지정 구성원만 허용한다 ' + intent, () => {
    const rows = cases().filter((x) => x.intent === intent);
    assert.equal(rows.length, 18);
    for (const { cfg, body, info, list, label, expected } of rows)
      assert.equal(permitted(cfg, body, info, list), expected, label);
  });
}
test('입력 누락과 오류 응답은 모두 거절한다', () => {
  const { cfg, body, info, list } = cases()[0];
  for (let i = 0; i < 4; i++) {
    const args = [cfg, body, info, list];
    args[i] = null;
    assert.equal(permitted(...args), false);
  }
  assert.equal(permitted(cfg, body, { ...info, ok: false }, list), false);
  assert.equal(permitted(cfg, body, info, { ...list, ok: false }), false);
  assert.equal(permitted({ ...cfg, bot: cfg.tester }, body, info, list), false);
});
