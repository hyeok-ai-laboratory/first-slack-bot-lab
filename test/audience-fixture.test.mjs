import test from 'node:test';
import assert from 'node:assert/strict';
import { inject } from '../experiments/134/fixture.mjs';

test('권한 전환 모의 지점이 없거나 둘이면 실행하지 않는다', () => {
  const anchors = [
    'let fault;',
    'members: [bot, ...members]',
    "if ('fault' in body) fault = body.fault;",
    '      writes,',
    "if (url === '/pages/' + cfg.task) {",
    "if (url === '/data_sources/' + cfg.source + '/query') {",
  ];
  const source = anchors.join('\n');
  const code = inject(source);
  assert.match(code, /extra \? 2 : 1/);
  assert.equal(code.match(/changes\+\+/g).length, 2);
  for (const anchor of anchors) {
    assert.throws(() => inject(source.replace(anchor, '')), /Unexpected fixture/);
    assert.throws(() => inject(source + '\n' + anchor), /Unexpected fixture/);
  }
});
