// Real local OpenSSH pipes. Only the Docker/psql transport is replaced by pg.
import assert from 'node:assert/strict';
import { writeFileSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { session } from '../32/ssh.mjs';

export async function operator(lab) {
  const { home, pool } = lab;
  await pool.query('create role operator32 login');
  const ssh = await session(lab);
  const command = pathToFileURL(resolve('team/writes.mjs')).href;
  // PATH contains just one disposable executable. Never fall back to a host Docker client.
  writeFileSync(
    home + '/force.mjs',
    'process.env.PATH=' + JSON.stringify(home) + ';await import(' + JSON.stringify(command) + ');',
    { mode: 0o600 },
  );
  const path = home + '/sshd.conf';
  const old = readFileSync(path, 'utf8');
  assert.equal(old.match(/^ForceCommand /gm)?.length, 1);
  writeFileSync(
    path,
    old.replace(
      /^ForceCommand .+$/m,
      'ForceCommand ' + process.execPath + ' ' + home + '/force.mjs',
    ),
  );
  writeFileSync(home + '/db.json', JSON.stringify(lab.config), { mode: 0o600 });
  const stub = readFileSync(new URL('./transport.cjs', import.meta.url), 'utf8');
  writeFileSync(home + '/docker', '#!' + process.execPath + ' --\n' + stub, { mode: 0o700 });
  return ssh;
}
