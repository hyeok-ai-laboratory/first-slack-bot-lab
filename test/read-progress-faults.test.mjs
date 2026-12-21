import test from 'node:test';
import assert from 'node:assert/strict';
import { instrument } from '../experiments/95/faults.mjs';
test('검증 대상 경로가 없거나 중복된 경우 모의 응답을 만들지 않는다', () => {
  const fixture = [
    'let fault;',
    "if (url === '/graphql') {",
    'return send(result);',
    '      writes,',
  ];
  for (const anchor of fixture) {
    assert.throws(
      () => instrument(fixture.filter((x) => x !== anchor).join('\n')),
      /unexpected fixture/,
    );
    assert.throws(() => instrument([...fixture, anchor].join('\n')), /unexpected fixture/);
  }
});
test('정상 응답 직후에만 가상 권한 오류를 주입하고 요청 수를 센다', () => {
  const source = `
 let fault;
 function run(url,body,req,result,send){
 if(url==='/control')return {
      writes,
 };
 if (url === '/graphql') {
 if(fault==='denied')return 'denied';
 return send(result);
 }
 }
 const writes=0;
 fault='after:denied';
 return run;`;
  const run = new Function(instrument(source))();
  const call = (query = 'query Progress') =>
    run('/graphql', { query }, { method: 'POST' }, 'initial', (x) => x);
  assert.equal(call(), 'initial');
  assert.equal(call(), 'denied');
  assert.equal(run('/control').githubReads, 2);
  assert.throws(() => call('mutation'), /read only/);
});
