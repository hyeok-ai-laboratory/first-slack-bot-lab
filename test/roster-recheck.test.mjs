import assert from 'node:assert/strict';
import test from 'node:test';
import { guard, roster } from '../experiments/233/patch.mjs';
const marker = 'export function allowed(c, m, cfg, user) {';
const mock = 'members: [bot, ...members.slice(0, extra ? 2 : 1)]';
test('수신기와 가상 명단의 교체 위치가 없거나 중복이면 실행하지 않는다', () => {
  for (const code of ['', marker + marker]) assert.throws(() => guard(code));
  for (const code of ['', mock, mock + mock]) assert.throws(() => roster(code));
});
test('완결 확인은 원래 권한 검사를 대체하지 않는다', async () => {
  const code = guard(marker + 'return user===cfg.tester;}');
  const { allowed } = await import('data:text/javascript,' + encodeURIComponent(code));
  const c = { pending_shared: [] },
    cfg = { tester: 'UTEST' },
    m = { response_metadata: { next_cursor: '' } };
  assert(allowed(c, m, cfg, 'UTEST'));
  assert(!allowed(c, m, cfg, 'UOTHER'));
  assert(!allowed(c, m, {}, undefined));
  assert(!allowed(c, m, { tester: null }, null));
  for (const value of [null, undefined, false, [], 0, 'more']) {
    assert(!allowed(c, { response_metadata: { next_cursor: value } }, cfg, 'UTEST'));
  }
  for (const value of [null, undefined, {}, false, ['other']]) {
    assert(!allowed({ pending_shared: value }, m, cfg, 'UTEST'));
  }
});
test('가상 명단은 사용자 수를 바꾸지 않고 완결 정보만 바꾼다', () => {
  const result = roster(mock + ', is_pending_ext_shared: false,');
  assert(result.includes('[bot, members[0]]'));
  assert(result.includes("next_cursor:''"));
  assert(result.includes('next_cursor:false'));
  assert(!result.includes('slice'));
});
