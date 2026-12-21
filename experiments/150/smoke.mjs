import { execFileSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { assemble } from '../126/assemble.mjs';

const mode = process.argv[2];
if (mode !== undefined && mode !== 'retire') throw Error('Expected optional retire');
const pack = assemble();
try {
  const opts = { cwd: pack, stdio: 'inherit' };
  const files = execFileSync(
    'git',
    [
      'archive',
      'HEAD',
      'package.json',
      'package-lock.json',
      'experiments',
      'workflows/citation-dispatch.json',
      'workflows/retire-citations.json',
    ],
    { maxBuffer: 16 * 1024 * 1024 },
  );
  execFileSync('tar', ['-xf', '-'], { cwd: pack, input: files });
  execFileSync('npm', ['ci', '--ignore-scripts', '--offline', '--no-audit'], opts);
  for (const style of ['single', 'paired'])
    execFileSync(
      process.execPath,
      ['experiments/54/team-smoke.mjs', style, 'lookup', ...(mode ? [mode] : [])],
      opts,
    );
} finally {
  rmSync(pack, { recursive: true, force: true });
}
