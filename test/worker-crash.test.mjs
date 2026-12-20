import assert from 'node:assert/strict';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { configure } from '../experiments/64/local.mjs';

const adapt = (path, source) => configure(path, source, '127.0.0.1:27001', '/tmp/lab', 27002);
test('실험용 API 복사본은 모의 경로와 임시 DB만 사용한다', () => {
  const api = adapt(
    'api.mjs',
    `const mock = env.LAB_MOCK === '1';
const base='http://fixture:8080/';
const options={host: 'db',user: 'lab',database: 'lab',};`,
  );
  assert(api.includes('const mock = true;'));
  assert(api.includes('http://127.0.0.1:27001/'));
  assert(api.includes("host: '127.0.0.1', port:27002,"));
  assert.throws(() => adapt('api.mjs', 'fixture:8080'), /unexpected mock source/);
});
const fixture = `
const url='ws://fixture:8080';
let writes = 0, drop = true;
function handle(req) {
  if (req.method === 'PATCH') {
    writes++;
    if(drop){ drop = false; return res.destroy(); }
  }
  return {
      writes,
  };
}
server.listen(8080);
handle;`;
for (const phase of ['before', 'after']) {
  test('PATCH 수신과 반영을 구분하고 첫 요청의 응답만 보류한다 · ' + phase, () => {
    const script = configure('fixture.mjs', fixture, '127.0.0.1:27001', '/tmp/lab', 27002, phase);
    assert(script.includes('ws://127.0.0.1:27001'));
    const handle = runInNewContext(script, {
      server: { listen: (port, host) => assert.deepEqual([port, host], [27001, '127.0.0.1']) },
    });
    const patch = { method: 'PATCH' };
    assert.equal(handle(patch), undefined);
    const changes = phase === 'after' ? 1 : 0;
    assert.deepEqual({ ...handle({ method: 'GET' }) }, { patches: 1, writes: changes });
    assert.deepEqual({ ...handle(patch) }, { patches: 2, writes: changes + 1 });
  });
}
test('장애 주입 위치가 없거나 중복되거나 시점이 잘못되면 중단한다', () => {
  for (const source of [
    fixture.replace('res.destroy()', 'res.end()'),
    fixture + "if (req.method === 'PATCH') { }",
  ])
    assert.throws(() => adapt('fixture.mjs', source), /unexpected mock source/);
  assert.throws(
    () => configure('fixture.mjs', fixture, '127.0.0.1:27001', '/tmp/lab', 27002, 'typo'),
    /before or after/,
  );
});
