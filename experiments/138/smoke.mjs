import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { assemble, git, receiver } from '../126/assemble.mjs';

export function run(experiment) {
  const pack = assemble();
  const opts = { cwd: pack, stdio: 'inherit' };
  function add(name, contents) {
    const path = join(pack, 'experiments', name);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, contents, { flag: 'wx', mode: 0o600 });
  }
  try {
    const main = 'c644ac09bcdaae9013f5ca0dd9781fbdb8921e31';
    for (const path of [
      '8/cluster.mjs',
      '32/ssh.mjs',
      '40/startup.mjs',
      '64/local.mjs',
      '74/events.mjs',
      '122/transport.mjs',
      '122/transport.cjs',
    ]) {
      const ref = path.startsWith('122/') ? receiver : main;
      add(path, git(process.cwd(), 'show', ref + ':experiments/' + path));
    }
    add('138/check.mjs', readFileSync(new URL('check.mjs', import.meta.url)));
    for (const name of experiment === '142' ? ['fixture.mjs', 'receiver.mjs'] : ['receiver.mjs']) {
      const path = experiment + '/' + name;
      add(path, readFileSync(new URL('../' + path, import.meta.url)));
    }
    execFileSync('npm', ['ci', '--ignore-scripts', '--offline', '--no-audit', '--no-fund'], opts);
    execFileSync(process.execPath, ['experiments/' + experiment + '/receiver.mjs'], opts);
  } finally {
    rmSync(pack, { recursive: true, force: true });
  }
}
if (import.meta.main) run('138');
