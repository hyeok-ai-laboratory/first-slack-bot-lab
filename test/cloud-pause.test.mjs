import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const linux = { skip: process.platform !== 'linux' };
const expected = 'compose --env-file /dev/null -p toast-private -f compose.yaml stop n8n\n';

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'lab-pause-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const log = join(root, 'calls');
  // Only these two executables are on PATH. No access to a running Docker daemon.
  function put(name, data, mode = 0o600) {
    writeFileSync(join(root, name), data, { mode });
  }
  put('git', '#!/bin/sh\necho fixture\n', 0o700);
  put(
    'docker',
    `#!/bin/sh
printf '%s\\n' "$*" >> "$LOG"
[ "$TEAM_FILE" = './team/schema.sql' ] || exit 10
[ "\${#LAB_PASSWORD}" = 64 ] || exit 11
exit "$RESULT"
`,
    0o700,
  );
  function invoke(action, options = {}) {
    const result = spawnSync(process.execPath, ['scripts/cloud.mjs', action], {
      encoding: 'utf8',
      env: { PATH: root, LOG: log, TOAST_HOME: root, RESULT: '0', ...options },
    });
    assert.ifError(result.error);
    assert.equal(result.signal, null);
    return { status: result.status, calls: existsSync(log) ? readFileSync(log, 'utf8') : '' };
  }
  return { put, invoke };
}

for (const scenario of [
  '모두 누락',
  '팀 설정 누락',
  '잘못된 비밀번호',
  '잘못된 팀 설정',
  '공개 권한',
]) {
  test('pause는 n8n만 한 번 중지한다 · ' + scenario, linux, (t) => {
    const { put, invoke } = fixture(t);
    if (scenario !== '모두 누락')
      put(
        'toast-private.env',
        scenario === '잘못된 비밀번호' ? 'invalid' : 'LAB_PASSWORD=' + 'a'.repeat(64),
      );
    if (!['모두 누락', '팀 설정 누락'].includes(scenario))
      put('team.env', 'invalid', scenario === '공개 권한' ? 0o644 : 0o600);
    assert.deepEqual(invoke('pause'), { status: 0, calls: expected });
  });
}

test('pause는 중지 실패 시 재시작이나 삭제 없이 실패를 반환한다', linux, (t) => {
  const { invoke } = fixture(t);
  const result = invoke('pause', { RESULT: '12' });
  assert.notEqual(result.status, 0);
  assert.equal(result.calls, expected);
});

test(
  '경로 없는 pause, 알 수 없는 동작, 인증 파일 없는 status와 deploy는 Docker를 호출하지 않는다',
  linux,
  (t) => {
    const { invoke } = fixture(t);
    for (const action of ['pause', 'paus', 'status', 'deploy']) {
      const result = invoke(action, action === 'pause' ? { TOAST_HOME: '' } : {});
      assert.notEqual(result.status, 0);
      assert.equal(result.calls, '');
    }
  },
);
