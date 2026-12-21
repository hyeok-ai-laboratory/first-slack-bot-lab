import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { assemble, files, git, receiver } from './assemble.mjs';

const main = 'ac01711f944138f1386062ec3d631cb21b37cee1';
const source = process.cwd();
const dirty = mkdtempSync(join(tmpdir(), 'toast-input-'));
const cleanup = [dirty];
function add(root, file, body) {
  const path = join(root, file);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, body, { flag: 'wx', mode: 0o600 });
}
function list(dir) {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((f) => !f.isDirectory())
    .map((f) => join(f.parentPath, f.name).slice(dir.length + 1))
    .sort();
}
try {
  git(
    source,
    '-c',
    'protocol.allow=never',
    '-c',
    'protocol.file.allow=always',
    'clone',
    '--shared',
    '--no-checkout',
    source,
    dirty,
  );
  add(dirty, '.local/team.env', 'fixture only');
  add(dirty, 'team/local.mjs', 'untracked');
  add(dirty, 'team/api.mjs', 'modified');
  const pack = assemble(dirty);
  cleanup.push(pack);
  const clean = assemble(source);
  cleanup.push(clean);
  assert.notEqual(clean, pack);
  for (const root of [clean, pack]) assert.deepEqual(list(root), files.toSorted());
  for (const file of files)
    assert.deepEqual(readFileSync(join(pack, file)), readFileSync(join(clean, file)));
  assert.equal(readFileSync(join(dirty, 'team/api.mjs'), 'utf8'), 'modified');
  assert.notEqual(readFileSync(join(pack, 'team/api.mjs'), 'utf8'), 'modified');
  console.log('Two identical exports, files', files.length, 'unexpected files 0');

  // Add test-only dependencies to one disposable copy after comparing the exports.
  for (const path of [
    '8/cluster.mjs',
    '32/ssh.mjs',
    '40/startup.mjs',
    '64/local.mjs',
    '74/events.mjs',
    '122/transport.cjs',
    '122/transport.mjs',
    '122/smoke.mjs',
  ]) {
    const file = 'experiments/' + path;
    const ref = path.startsWith('122/') ? receiver : main;
    let code = git(source, 'show', ref + ':' + file).toString();
    if (path === '122/smoke.mjs') {
      const anchor = 'const r = await control();';
      assert.equal(code.split(anchor).length, 2);
      code = code.replace(anchor, "await ask('업무 브리핑', /대기 1건.*가상점검/s);\n" + anchor);
    }
    add(pack, file, code);
  }
  execFileSync('npm', ['ci', '--ignore-scripts', '--offline', '--no-audit', '--no-fund'], {
    cwd: pack,
  });
  execFileSync(process.execPath, ['experiments/122/smoke.mjs'], { cwd: pack, stdio: 'inherit' });
} finally {
  for (const dir of cleanup) rmSync(dir, { recursive: true, force: true });
}
