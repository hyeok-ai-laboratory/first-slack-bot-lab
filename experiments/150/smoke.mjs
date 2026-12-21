import { execFileSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { assemble } from '../126/assemble.mjs';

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
    ],
    { maxBuffer: 16 * 1024 * 1024 },
  );
  execFileSync('tar', ['-xf', '-'], { cwd: pack, input: files });
  execFileSync('npm', ['ci', '--ignore-scripts', '--offline', '--no-audit'], opts);
  for (const style of ['single', 'paired'])
    execFileSync(process.execPath, ['experiments/54/team-smoke.mjs', style, 'lookup'], opts);
} finally {
  rmSync(pack, { recursive: true, force: true });
}
