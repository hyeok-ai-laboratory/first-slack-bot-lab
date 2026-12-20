import fs from 'node:fs';
import assert from 'node:assert/strict';
export const types = ['exp', 'feat', 'fix', 'refactor', 'infra', 'docs', 'test', 'chore'];
export function task(branch) {
  const match = /^([a-z]+)\/([1-9]\d*)-[a-z0-9]+(?:-[a-z0-9]+)*$/.exec(branch);
  assert(match && types.includes(match[1]), '브랜치 형식 예시: feat/12-slack-trigger');
  const [, type, id] = match;
  return { type, id, prefix: '[' + type.toUpperCase() + ']' };
}
export const template = (type) =>
  fs.readFileSync('.github/PULL_REQUEST_TEMPLATE/' + type + '.md', 'utf8');
export function validatePR({ branch, title, body, sha }) {
  const { type, id, prefix } = task(branch);
  assert(
    title.startsWith(prefix + ' ') && title.endsWith(' (#' + id + ')'),
    'PR 유형과 이슈 번호 확인',
  );
  const sections = new Map(
    body
      .replace(/\r/g, '')
      .replace(/<!--[\s\S]*?-->/g, '')
      .split(/^## /m)
      .slice(1)
      .map((section) => {
        const [heading, ...lines] = section.split('\n');
        return [heading.trim(), lines.join('\n').trim()];
      }),
  );
  for (const [, heading] of template(type).matchAll(/^## (.+)$/gm))
    assert(sections.get(heading), '비어 있는 항목: ' + heading);
  assert.equal(sections.get('관련 이슈'), 'Closes #' + id);
  assert(sections.get('실행 증거').includes(sha), '최신 커밋 SHA가 필요합니다.');
}
export function verifyProof(proof, sha, branch) {
  assert.equal(proof.sha, sha, '코드 변경 후 재검증 필요');
  assert.equal(proof.branch, branch);
  assert(proof.command && proof.summary?.trim(), '실행 기록 누락');
}
