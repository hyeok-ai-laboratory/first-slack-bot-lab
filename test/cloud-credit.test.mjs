import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { sample } from '../experiments/163/sample.mjs';
import { fixtureTarget } from '../team/target.mjs';

const linux = { skip: process.platform !== 'linux' };

function deploy(
  t,
  plan,
  { change = '', at = sample().start, credentials = true, expire = '', mode = 0o600 } = {},
) {
  const root = mkdtempSync(join(tmpdir(), 'credit-deploy-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const put = (file, value, mode = 0o600) => writeFileSync(join(root, file), value, { mode });
  const get = (file) =>
    existsSync(join(root, file)) ? readFileSync(join(root, file), 'utf8') : '';
  if (plan) put('credit.json', typeof plan === 'string' ? plan : JSON.stringify(plan), mode);
  if (credentials) {
    put('toast-private.env', 'LAB_PASSWORD=' + 'f'.repeat(64));
    const settings = {
      ...fixtureTarget,
      SLACK_CHANNEL: 'CFIXTURE',
      NOTION_TOKEN: 'fixture',
      SLACK_APP_TOKEN: 'fixture',
      SLACK_BOT_TOKEN: 'fixture',
    };
    put(
      'team.env',
      Object.entries(settings)
        .map((pair) => pair.join('='))
        .join('\n'),
    );
  }
  put('verified-fixture', 'fixture');
  put(
    'clock.mjs',
    `import { existsSync } from 'node:fs';
  Date.now = () => existsSync(process.env.TOAST_HOME+'/expired') ? ${Date.parse(sample().stop)} : ${Date.parse(at)};`,
  );
  put('git', '#!/bin/sh\nif [ "$1" = rev-parse ]; then echo fixture; fi\n', 0o700);
  put(
    'docker',
    `#!/bin/sh
case "$*" in
  *'up -d --wait db') op=db ;;
  *'up -d --no-deps --force-recreate n8n') op=start ;;
  *'stop n8n') op=stop ;;
  *'max(generation)'*) op=previous; echo 0 ;;
  *'where generation>'*) op=health; echo t ;;
  *) op=unexpected ;;
esac
echo "$op" >> "$TOAST_HOME/log"
if [ "$op" = "$EXPIRE" ]; then echo yes > "$TOAST_HOME/expired"; fi
if [ "$op" = "$CHANGE" ]; then printf '\\n' >> "$TOAST_HOME/credit.json"; fi
`,
    0o700,
  );
  const r = spawnSync(
    process.execPath,
    ['--import', join(root, 'clock.mjs'), 'scripts/cloud.mjs', 'deploy', 'fixture'],
    {
      encoding: 'utf8',
      timeout: 30000,
      env: { PATH: root, TOAST_HOME: root, CHANGE: change, EXPIRE: expire },
    },
  );
  assert.ifError(r.error);
  assert.equal(r.signal, null);
  assert.doesNotMatch(r.stderr + r.stdout, /synthetic-private/);
  return {
    status: r.status,
    output: r.stderr,
    calls: get('log').trim().split('\n').filter(Boolean),
    release: get('release').trim(),
  };
}

test('비용 입력이 없으면 Docker를 호출하지 않는다', linux, (t) => {
  const r = deploy(t, null);
  assert.deepEqual(r.calls, []);
  assert.notEqual(r.status, 0);
});
test('인증 파일을 열기 전에 잘못된 비용 입력을 원문 없이 거부한다', linux, (t) => {
  const r = deploy(t, '{synthetic-private', { credentials: false });
  assert.match(r.output, /Deployment credit check failed/);
  assert.doesNotMatch(r.output, /toast-private\.env|team\.env/);
  assert.deepEqual(r.calls, []);
});
for (const [name, edit] of [
  ['잔액 부족', (p) => p.reservedKrw++],
  ['정리 시각에 만료', (p) => (p.expiresAt = p.end)],
  ['부분 적용', (p) => (p.monthly['2031-01'].network.covered = false)],
  ['월 한도 초과', (p) => p.monthly['2030-12'].existingKrw++],
  ['유료 전환', (p) => (p.noPaidConversion = false)],
  ['유료 모델', (p) => (p.llm = 'paid')],
]) {
  test('배포 전 거부 · ' + name, linux, (t) => {
    const p = sample();
    edit(p);
    const r = deploy(t, p);
    assert.deepEqual(r.calls, []);
    assert.notEqual(r.status, 0);
  });
}
test('시작 전과 중지 시각에는 배포하지 않는다', linux, (t) => {
  for (const at of [sample().checkedAt, sample().stop]) {
    const r = deploy(t, sample(), { at });
    assert.deepEqual(r.calls, []);
    assert.notEqual(r.status, 0);
  }
});
test('DB 준비 후 계획이 바뀌면 n8n을 기동하지 않는다', linux, (t) => {
  const r = deploy(t, sample(), { change: 'previous' });
  assert.deepEqual(r.calls, ['db', 'previous']);
  assert.notEqual(r.status, 0);
  assert.equal(r.release, '');
});
test(
  '기동 직후와 연결 확인 직후 변경은 수신기를 중지하고 배포 기록을 남기지 않는다',
  linux,
  (t) => {
    for (const change of ['start', 'health']) {
      const r = deploy(t, sample(), { change });
      assert.deepEqual(r.calls, [
        'db',
        'previous',
        'start',
        ...(change === 'health' ? ['health'] : []),
        'stop',
      ]);
      assert.notEqual(r.status, 0);
      assert.equal(r.release, '');
    }
  },
);
test('월 한도와 잔액 경계에서 변동이 없을 때만 확인한 SHA를 기록한다', linux, (t) => {
  const r = deploy(t, sample());
  assert.deepEqual(r.calls, ['db', 'previous', 'start', 'health']);
  assert.equal(r.status, 0);
  assert.equal(r.release, 'fixture');
});

test('공개 권한의 비용 파일은 사용하지 않는다', linux, (t) => {
  const r = deploy(t, sample(), { mode: 0o644 });
  assert.deepEqual(r.calls, []);
  assert.notEqual(r.status, 0);
});
test('DB 조회 중에 중지 시각이 지나면 다음 기동을 거부한다', linux, (t) => {
  const r = deploy(t, sample(), { expire: 'previous' });
  assert.deepEqual(r.calls, ['db', 'previous']);
  assert.notEqual(r.status, 0);
  assert.equal(r.release, '');
});
