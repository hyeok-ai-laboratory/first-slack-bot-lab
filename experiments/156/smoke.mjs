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
