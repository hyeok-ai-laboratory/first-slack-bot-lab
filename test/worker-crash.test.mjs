import assert from 'node:assert/strict';
import test from 'node:test';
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
test('실험 복사본에서만 PATCH 응답을 보류하고 대상 코드가 바뀌면 중단한다', () => {
  const script = adapt(
    'fixture.mjs',
    "const url='ws://fixture:8080';if(drop)return res.destroy();server.listen(8080);",
  );
  assert.equal(
    script,
    "const url='ws://127.0.0.1:27001';if(drop)return;server.listen(27001,'127.0.0.1');",
  );
  assert.throws(() => adapt('fixture.mjs', script), /unexpected mock source/);
});
