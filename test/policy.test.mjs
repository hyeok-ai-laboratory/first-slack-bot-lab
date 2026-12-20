import test from 'node:test';
import assert from 'node:assert/strict';
import { types, task, template, validatePR, verifyProof } from '../scripts/policy.mjs';
const sha = 'a'.repeat(40);
for (const type of types)
  test(type + ' 양식과 브랜치가 연결된다', () => {
    const branch = type + '/12-lab-test';
    const title = task(branch).prefix + ' 실험 (#12)';
    const body = template(type)
      .replace('Closes #', 'Closes #12')
      .replace(/<!--.*?-->/g, '실제 검증 ' + sha);
    validatePR({ branch, title, body, sha });
    assert.throws(() => validatePR({ branch, title, body, sha: 'b'.repeat(40) }));
    assert.throws(() => validatePR({ branch, title, body: body.replace('#12', '#13'), sha }));
    assert.throws(() => validatePR({ branch, title, body: template(type), sha }));
  });
test('잘못된 유형, 번호 누락, main 차단', () => {
  for (const name of ['main', 'feat/login', 'junk/1-task', 'fix/0-task'])
    assert.throws(() => task(name));
});
test('다른 브랜치나 이전 커밋의 증거는 사용할 수 없다', () => {
  const branch = 'feat/1-slack';
  const proof = { branch, sha, command: 'node', summary: '정상 종료' };
  verifyProof(proof, sha, branch);
  assert.throws(() => verifyProof(proof, sha, 'feat/2-slack'));
  assert.throws(() => verifyProof(proof, 'other', branch));
});

test('마지막 항목이 제목뿐인 PR은 반려한다', () => {
  const branch = 'chore/1-dev-environment';
  const body = template('chore')
    .replace('Closes #', 'Closes #1')
    .replace(/<!--.*?-->/g, sha)
    .trim()
    .split('\n')
    .slice(0, -1)
    .join('\n')
    .trim();
  assert.throws(
    () => validatePR({ branch, title: '[CHORE] 설정 (#1)', body, sha }),
    /비어 있는 항목/,
  );
});
