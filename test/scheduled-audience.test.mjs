import test from 'node:test';
import assert from 'node:assert/strict';
import { configure, inject } from '../experiments/142/fixture.mjs';

test('루프백용으로 준비한 사본에만 지정 사용자를 설정한다', () => {
  const actor = 'bot: auth.user_id,';
  const source = 'const mock = true;' + actor;
  assert.match(configure(source), /tester:'ULABUSER'/);
  for (const code of [actor, source + actor, 'const mock = true;'])
    assert.throws(() => configure(code));
});
test('계측 위치가 없거나 모호하면 예약 실험을 시작하지 않는다', () => {
  const parts = [
    'let fault;',
    '      writes,',
    "if (url === '/conversations.members') return send({ members: [bot, ...members] });",
  ];
  const code = parts.join('\n');
  assert.match(inject(code), /joinedChecks\+\+/);
  for (const p of parts) {
    assert.throws(() => inject(code.replace(p, '')));
    assert.throws(() => inject(code + p));
  }
});
