import test from 'node:test';
import assert from 'node:assert/strict';
import { slackPurpose, notionPurpose } from '../experiments/170/gate.mjs';

test('슬랙 연결 및 조회와 메시지 발송을 호출 용도로 구분한다', () => {
  for (const method of [
    'auth.test',
    'apps.connections.open',
    'conversations.info',
    'conversations.members',
  ])
    assert.equal(slackPurpose(method), 'read');
  assert.equal(slackPurpose('chat.postMessage'), 'post');
  for (const unknown of [undefined, 'chat.update', 'chat.postMessage?x', '/api/chat.postMessage'])
    assert.throws(() => slackPurpose(unknown));
});
test('페이지 생성과 변경을 비용 검사에 포함하고 지정 자료 조회만 POST 읽기로 허용한다', () => {
  const source = 'example';
  assert.equal(notionPurpose('GET', 'pages/a'), 'read');
  assert.equal(notionPurpose('POST', 'data_sources/example/query', source), 'read');
  assert.equal(notionPurpose('POST', 'pages'), 'write');
  assert.equal(notionPurpose('PATCH', 'pages/1234-abcd'), 'write');
  for (const args of [
    ['POST', 'data_sources/foreign/query', source],
    ['PATCH', 'pages/'],
    ['POST', 'pages/'],
    ['DELETE', 'pages/a'],
    ['POST', 'data_sources/undefined/query'],
  ])
    assert.throws(() => notionPurpose(...args));
});
