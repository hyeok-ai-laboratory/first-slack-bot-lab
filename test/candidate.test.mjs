import assert from 'node:assert/strict';
import test from 'node:test';
import { checkedTree, entries, files } from '../experiments/126/assemble.mjs';

const oid = 'a'.repeat(40);
const row = (path, mode = '100644') => mode + ' blob ' + oid + '\t' + path + '\0';
const valid = files.map((path) => row(path)).join('');

test('결합 트리 값이 달라지거나 충돌 정보가 붙으면 중단', () => {
  const tree = 'c52ea7b9aa52a8f4a5ac20ae638c8e4f5f095a2a';
  assert.equal(checkedTree(tree + '\n'), tree);
  for (const value of [oid + '\n', tree + '\nconflict\n', ''])
    assert.throws(() => checkedTree(value));
});
test('일반 파일 29개만 추출하고 기록과 비공개 설정은 제외', () => {
  assert.equal(entries(valid).size, 29);
  for (const name of [
    '.local/team.env',
    'team/../.env',
    'experiments/log',
    'team/api.mjs',
    'team/local.mjs',
  ])
    assert.throws(() => entries(valid + row(name)));
});
test('누락, 불완전한 레코드와 심볼릭 링크를 거부', () => {
  const first = row(files[0]);
  for (const value of [
    valid.slice(first.length),
    valid.slice(0, -1),
    valid.replace(first, row(files[0], '120000')),
    valid.replace(oid, 'invalid'),
  ])
    assert.throws(() => entries(value));
});
