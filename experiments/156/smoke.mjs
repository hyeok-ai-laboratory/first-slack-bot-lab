import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, symlinkSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { assemble } from '../126/assemble.mjs';
import { connect } from './wire.mjs';

const pack = assemble();
try {
  const opts = { cwd: pack, stdio: 'inherit' };
  const files = execFileSync('git', ['archive', 'HEAD', 'experiments'], {
    maxBuffer: 16 * 1024 * 1024,
  });
  execFileSync('tar', ['-xf', '-'], { cwd: pack, input: files });
  if (process.argv[2] === 'before-prefix') {
    const ref = '0a1cb290936b5b89e92abd8ebd360ff51ec3a388';
    for (const f of ['experiments/170/install.mjs', 'experiments/172/install.mjs'])
      writeFileSync(
        join(pack, f),
        execFileSync('git', ['--no-replace-objects', 'show', ref + ':' + f]),
      );
  }
  const workflow = join(pack, 'workflows/team.json');
  writeFileSync(workflow, JSON.stringify(connect(JSON.parse(readFileSync(workflow, 'utf8')))));
  execFileSync('npm', ['ci', '--ignore-scripts', '--offline', '--no-audit', '--no-fund'], opts);
  symlinkSync(
    resolve('node_modules/@electric-sql'),
    join(pack, 'node_modules/@electric-sql'),
    'dir',
  );
  execFileSync(process.execPath, ['experiments/156/receiver.mjs', ...process.argv.slice(2)], opts);
} finally {
  rmSync(pack, { recursive: true, force: true });
}
