import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

export const receiver = 'fba8fc0a88bdad203fe8d92067d7633ee8505e1f';
const briefing = '24c64fbce08817afd886d4f48e5b0b96f1675642';
const expected = 'c52ea7b9aa52a8f4a5ac20ae638c8e4f5f095a2a';
export const files = Object.freeze([
  'compose.yaml',
  'package.json',
  'package-lock.json',
  'workflows/team.json',
  'workflows/team.md',
  'team/api.mjs',
  'team/approval.mjs',
  'team/calendar.mjs',
  'team/check.mjs',
  'team/fixture.mjs',
  'team/health.mjs',
  'team/lab.mjs',
  'team/mock.yaml',
  'team/nodes/Team.node.js',
  'team/nodes/TeamTrigger.node.js',
  'team/policy.mjs',
  'team/preflight.mjs',
  'team/progress.mjs',
  'team/schedule-check.mjs',
  'team/schedule.mjs',
  'team/schema.sql',
  'team/socket.mjs',
  'team/target.mjs',
  'team/task-check.mjs',
  'team/task-command.mjs',
  'team/tasks.mjs',
  'team/write-command.mjs',
  'team/write-control.sql',
  'team/writes.mjs',
]);

export function checkedTree(output) {
  if (output !== expected + '\n') throw Error('Unexpected merge tree');
  return expected;
}

export function entries(listing) {
  const rows = listing.split('\0');
  if (rows.pop() !== '') throw Error('Incomplete listing');
  const remaining = new Set(files);
  const result = new Map();
  for (const row of rows) {
    const match = /^100644 blob ([0-9a-f]{40})\t(.+)$/u.exec(row);
    if (!match || !remaining.delete(match[2])) throw Error('Unexpected file');
    result.set(match[2], match[1]);
  }
  if (remaining.size) throw Error('Missing file');
  return result;
}

export function git(cwd, ...args) {
  return execFileSync('git', ['--no-replace-objects', ...args], {
    cwd,
    env: { ...process.env, GIT_NO_LAZY_FETCH: '1' },
    stdio: ['ignore', 'pipe', 'ignore'],
  });
}

export function assemble(cwd = process.cwd()) {
  const tree = checkedTree(git(cwd, 'merge-tree', '--write-tree', receiver, briefing).toString());
  const blobs = entries(git(cwd, 'ls-tree', '-rz', tree, '--', ...files).toString());
  const out = mkdtempSync(join(tmpdir(), 'toast-candidate-'));
  try {
    for (const [path, oid] of blobs) {
      const target = join(out, path);
      mkdirSync(dirname(target), { recursive: true, mode: 0o700 });
      writeFileSync(target, git(cwd, 'cat-file', 'blob', oid), { flag: 'wx', mode: 0o600 });
    }
    return out;
  } catch (error) {
    rmSync(out, { recursive: true, force: true });
    throw error;
  }
}

if (import.meta.main) console.log(assemble());
