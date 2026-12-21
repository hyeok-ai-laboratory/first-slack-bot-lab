import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { assemble, git, receiver } from '../126/assemble.mjs';

const pack = assemble();
const opts = { cwd: pack, stdio: 'inherit' };
function add(name, contents) {
  const path = join(pack, name);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, contents, { flag: 'wx', mode: 0o600 });
}
try {
  const main = '2ddf09cb14b6877c51c4dbb40626f4d6b2bd3fff';
  for (const path of ['8/cluster.mjs', '40/startup.mjs', '64/local.mjs', '74/events.mjs']) {
    const file = 'experiments/' + path;
    add(file, git(process.cwd(), 'show', main + ':' + file));
  }
  for (const file of [
    'test/launch.test.mjs',
    'test/live-start.test.mjs',
    'experiments/10/mention.mjs',
    'experiments/130/fixture.mjs',
  ])
    add(file, git(process.cwd(), 'show', receiver + ':' + file));
  for (const name of ['fixture.mjs', 'receiver.mjs'])
    add('experiments/134/' + name, readFileSync(new URL(name, import.meta.url)));
  execFileSync('npm', ['ci', '--ignore-scripts', '--offline', '--no-audit', '--no-fund'], opts);
  execFileSync(
    process.execPath,
    ['--test', 'test/launch.test.mjs', 'test/live-start.test.mjs'],
    opts,
  );
  execFileSync(process.execPath, ['experiments/134/receiver.mjs'], opts);
} finally {
  rmSync(pack, { recursive: true, force: true });
}
