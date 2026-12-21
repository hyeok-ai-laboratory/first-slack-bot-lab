import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import YAML from 'yaml';
import { config, raw, sample } from '../experiments/130/fixture.mjs';

function run(t, action, rows, { change = false, missing = false, container = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'start-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(dir + '/.local');
  if (!missing) writeFileSync(dir + '/.local/team.env', raw(config));
  writeFileSync(
    dir + '/mock.mjs',
    `
 import {appendFileSync} from 'node:fs';
 const replies=${JSON.stringify(rows)};
 globalThis.fetch=async(url,opts)=>{
 if(opts.body || !['POST','GET'].includes(opts.method)) throw Error('unexpected transport');
 appendFileSync('reads','.');
 if(${change} && replies.length===2) appendFileSync('.local/team.env','\\nSLACK_TEAM=TOther');
 return Response.json(replies.shift());
 };`,
  );
  for (const file of ['docker', 'n8n'])
    writeFileSync(dir + '/' + file, '#!/bin/sh\necho "$@" >> calls\n', { mode: 0o700 });
  const env = {
    PATH: dir,
    NODE_OPTIONS: '--import=' + dir + '/mock.mjs',
    LAB_MOCK: action === 'up' ? '1' : '0',
  };
  let bin = process.execPath,
    args = [resolve('team/lab.mjs'), action];
  if (container) {
    const service = YAML.parse(readFileSync('compose.yaml', 'utf8')).services.n8n;
    const script = service.command[0]
      .replaceAll('$$', '$')
      .replaceAll('/run/secrets/team', '.local/team.env')
      .replaceAll('/opt/team/', resolve('team') + '/');
    bin = service.entrypoint[0];
    args = [...service.entrypoint.slice(1), script];
    writeFileSync(dir + '/node', '#!/bin/sh\nexec "' + process.execPath + '" "$@"\n', {
      mode: 0o700,
    });
  }
  const r = spawnSync(bin, args, { cwd: dir, encoding: 'utf8', env, timeout: 12000 });
  const log = (name) =>
    existsSync(dir + '/' + name) ? readFileSync(dir + '/' + name, 'utf8') : '';
  assert.equal(r.error, undefined);
  assert.doesNotMatch(r.stdout + r.stderr, /fixture-|SLACK_|NOTION_/);
  return {
    status: r.status,
    reads: log('reads').length,
    calls: log('calls'),
    output: (r.stdout + r.stderr).trim(),
  };
}
test('live는 추가 구성원과 검사 도중 설정 교체를 거절한다', (t) => {
  const extra = sample();
  extra[2].members.push('UOTHER');
  for (const [rows, options, stage, n] of [
    [extra, {}, 'channel', 3],
    [sample(), { change: true }, 'settings', 6],
    [[], { missing: true }, 'settings', 0],
  ]) {
    const r = run(t, 'live', rows, options);
    assert.equal(r.calls, '');
    assert.equal(r.status, 1);
    assert.equal(r.reads, n);
    assert.equal(JSON.parse(r.output).stage, stage);
  }
});
test('컨테이너 기동에서 DB 소속 오류는 워크플로 가져오기 전에 멈춘다', (t) => {
  const rows = sample();
  rows[3].parent.database_id = rows[3].id;
  const r = run(t, 'live', rows, { container: true });
  assert.equal(r.calls, '');
  assert.equal(r.status, 1);
  assert.equal(r.reads, 4);
  assert.equal(JSON.parse(r.output).stage, 'source');
});
test('정상 기동만 검사 후 허용하고 모의 기동과 중지는 외부 확인 없이 유지한다', (t) => {
  for (const container of [false, true]) {
    const r = run(t, 'live', sample(), { container });
    assert.equal(r.status, 0, r.output);
    assert.equal(r.reads, 6);
    assert.match(
      r.calls,
      container ? /import:workflow.*publish:workflow.*start/s : /toast-private.*up -d/,
    );
    const local = run(t, 'up', [], { container, missing: true });
    assert.equal(local.status, 0);
    assert.equal(local.reads, 0);
  }
  const stop = run(t, 'stop-live', [], { missing: true });
  assert.equal(stop.reads, 0);
  assert.match(stop.calls, /toast-private.*down/);
});
