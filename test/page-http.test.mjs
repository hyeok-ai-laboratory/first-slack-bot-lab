import test from 'node:test';
import assert from 'node:assert/strict';
import { http, endpoint, read } from '../experiments/207/transport.mjs';
import { list } from '../experiments/207/fixture.mjs';

test('문서 ID와 소속을 대조하고 허용되지 않은 문서는 관측하지 않는다', () => {
  for (const alter of [
    (p) => (p.parent.database_id = 'elsewhere'),
    (p) => (p.parent.data_source_id = 'elsewhere'),
    (p) => (p.in_trash = true),
    (p) => (p.archived = true),
    (p) => (p.id = 'other'),
    (p) => delete p.parent,
  ]) {
    const body = list(0, true);
    alter(body.results[19]);
    const result = read({ statusCode: 200, data: JSON.stringify(body) });
    assert.equal(result.results.length, 19);
    assert.equal(result.results[0].confirmed, false);
    assert.equal(result.next_cursor, null);
    assert.equal(result.has_more, null);
  }
});
test('요청 대상과 재시도, 재지정 설정을 고정한다', () => {
  for (const port of ['8080', '//host', 443, 65536, 1.1]) assert.throws(() => endpoint(port));
  const node = http(31009);
  assert.equal(new URL(node.parameters.url).origin, 'http://127.0.0.1:31009');
  assert.equal(node.retryOnFail, false);
  assert.equal(node.parameters.options.redirect.redirect.followRedirects, false);
  assert.equal(node.parameters.method, 'POST');
});
test('오류 응답을 정상 결과로 해석하거나 원문 필드를 출력하지 않는다', () => {
  const data = list(100);
  data.results[0].extra = 'hidden';
  const text = JSON.stringify(data);
  for (const statusCode of [301, 307, 403, 429, 500, '200', undefined]) {
    assert.deepEqual(read({ statusCode, data: text }), {
      results: [],
      next_cursor: null,
      has_more: null,
    });
  }
  const end = read({ statusCode: 200, data: text });
  assert.equal(end.has_more, false);
  assert.equal(end.results.length, 20);
  assert.equal(JSON.stringify(end).includes('hidden'), false);
});
test('허용된 최신판의 결정이 손상되어도 버전은 격리할 수 있게 전달한다', () => {
  const data = list(0, true);
  delete data.results[0].decision;
  const out = read({ statusCode: 200, data: JSON.stringify(data) });
  assert.deepEqual(out.results[0], { id: 'D001', revision: 2, confirmed: null, decision: null });
  assert.equal(out.has_more, null);
});
