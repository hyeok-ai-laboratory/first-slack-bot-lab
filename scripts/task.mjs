import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { task, types, template, validatePR, verifyProof } from './policy.mjs';

const run = (bin, ...args) =>
  execFileSync(bin, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }).trim();
const git = (...args) => run('git', ...args);
const gh = (...args) => run('gh', ...args);
const clean = () => assert(!git('status', '--porcelain'), '작업 트리를 정리하세요');
const current = () => git('branch', '--show-current');
const head = () => git('rev-parse', 'HEAD');
const path = (name) => git('rev-parse', '--git-path', name);
const [action, arg, second, ...rest] = process.argv.slice(2);

function issue({ id, prefix }) {
  const data = JSON.parse(gh('issue', 'view', id, '--json', 'title,state'));
  assert(data.state === 'OPEN' && data.title.startsWith(prefix + ' '), '열린 이슈와 유형 확인');
  return data.title;
}
function gate(sha, branch) {
  clean();
  task(branch);
  assert.equal(branch, current());
  assert.equal(sha, head());
  verifyProof(JSON.parse(fs.readFileSync(path('lab-proof.json'), 'utf8')), sha, branch);
  execFileSync(process.execPath, ['node_modules/prettier/bin/prettier.cjs', '--check', '.'], {
    stdio: 'inherit',
  });
  for (const args of [['scripts/check.mjs'], ['--test']])
    execFileSync(process.execPath, args, { stdio: 'inherit' });
}
switch (action) {
  case 'labels':
    for (const t of types)
      gh('label', 'create', 'type: ' + t, '--color', '286895', '--description', t + ' 작업');
    break;
  case 'start': {
    clean();
    const branch = arg + '/' + second;
    const info = task(branch);
    issue(info);
    git('fetch', 'origin', 'main');
    git('switch', '--no-track', '-c', branch, 'origin/main');
    break;
  }
  case 'message': {
    const { id } = task(current());
    const line = fs.readFileSync(arg, 'utf8').split(/\r?\n/)[0];
    assert(
      /^(exp|feat|fix|test|docs|refactor|infra|chore): .+/.test(line) &&
        line.endsWith(' (#' + id + ')'),
      '예: test: 경계값 검증 (#12)',
    );
    break;
  }
  case 'verify': {
    clean();
    const branch = current();
    const { type, id } = task(branch);
    const sha = head();
    assert(arg?.trim() && second, 'verify "관찰한 결과" 실행파일 인자...');
    const record = path('lab-proof.json');
    fs.rmSync(record, { force: true });
    execFileSync(second, rest, { stdio: 'inherit' });
    clean();
    assert.equal(head(), sha);
    assert.equal(current(), branch);
    fs.writeFileSync(record, JSON.stringify({ sha, branch, command: second, summary: arg }));
    const draft = path('lab-pr.md');
    const previous = fs.existsSync(draft) ? fs.readFileSync(draft, 'utf8') : '';
    const base = previous.split(/\r?\n/).includes('Closes #' + id)
      ? previous
      : template(type).replace('Closes #', 'Closes #' + id);
    fs.writeFileSync(
      draft,
      base
        .replace(/\r/g, '')
        .replace(
          /## 실행 증거\n[\s\S]*?(?=\n## )/,
          () => '## 실행 증거\n\n' + sha + '\n\n' + arg + '\n',
        ),
    );
    console.log('PR 초안 작성:', draft);
    break;
  }
  case 'gate':
    gate(arg, second);
    break;
  case 'submit': {
    const branch = current(),
      info = task(branch),
      sha = head();
    const title = issue(info) + ' (#' + info.id + ')';
    const file = path('lab-pr.md');
    validatePR({ branch, title, body: fs.readFileSync(file, 'utf8'), sha });
    gate(sha, branch);
    git('push', '-u', 'origin', branch);
    console.log(
      gh(
        'pr',
        'create',
        '--base',
        'main',
        '--head',
        branch,
        '--title',
        title,
        '--body-file',
        file,
        '--label',
        'type: ' + info.type,
      ),
    );
    break;
  }
  case 'ci': {
    const pr = JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8')).pull_request;
    validatePR({ branch: pr.head.ref, title: pr.title, body: pr.body, sha: pr.head.sha });
    break;
  }
  default:
    throw Error('labels / start / verify / submit / gate / message / ci');
}
