import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import YAML from 'yaml';
import { types, template } from './policy.mjs';
const staged = process.argv[2] === 'staged';
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' });
const files = git(
  ...(staged
    ? ['diff', '--cached', '--name-only', '--diff-filter=ACMR', '-z']
    : ['ls-files', '-z']),
)
  .split('\0')
  .filter(Boolean);
if (staged) {
  const local = process.platform === 'win32' ? '.tools/gitleaks.exe' : '.tools/gitleaks';
  execFileSync(
    fs.existsSync(local) ? local : 'gitleaks',
    ['git', '--staged', '--redact', '--no-banner'],
    { stdio: 'inherit' },
  );
}
for (const file of files) {
  const read = () => (staged ? git('show', ':' + file) : fs.readFileSync(file, 'utf8'));
  if (staged && /\.(json|ya?ml|m?js|md|ts)$/.test(file) && file !== 'package-lock.json') {
    const prettier = await import('prettier');
    assert(
      await prettier.check(read(), { ...(await prettier.resolveConfig(file)), filepath: file }),
      'npm run format 후 다시 stage: ' + file,
    );
  }
  if (/\.ya?ml$/.test(file)) YAML.parse(read());
  if (!file.startsWith('workflows/') || !file.endsWith('.json')) continue;
  const flow = JSON.parse(read());
  assert(
    flow.active !== true && !Object.keys(flow.pinData ?? {}).length,
    '활성 상태와 고정 실행 데이터 제거',
  );
  const names = new Set();
  for (const node of flow.nodes) {
    assert(
      node.name?.trim() &&
        !names.has(node.name) &&
        !/^(HTTP Request|Code|If|Slack|Notion|Postgres|AI Agent)\s*\d*$/i.test(node.name),
      '노드 목적을 이름으로 설명하세요',
    );
    assert(
      !Object.keys(node.credentials ?? {}).length && !node.webhookId,
      '실제 인증 연결 및 웹훅 ID 제거',
    );
    names.add(node.name);
  }
}
for (const type of types) {
  const form = YAML.parse(fs.readFileSync('.github/ISSUE_TEMPLATE/' + type + '.yml', 'utf8'));
  assert.equal(form.title, '[' + type.toUpperCase() + '] ');
  assert.equal(form.body.length, 8);
  assert.equal(template(type).match(/^## /gm).length, 10);
}
console.log('8개 이슈 양식과 PR 템플릿 및 파일 검사 통과');
