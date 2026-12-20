import { execFileSync, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

// OpenSSH inetd mode over pipes. No network listener or system configuration changes.
export async function session({ pool, home, config }) {
  const admin = fileURLToPath(new URL('./admin.mjs', import.meta.url));
  for (const path of [home, process.execPath, admin]) assert.match(path, /^\/[a-zA-Z0-9_.\/-]+$/);
  const password = randomBytes(24).toString('hex');
  await pool.query("alter role operator32 password '" + password + "'");
  const { host, port, database } = config;
  const save = (name, body) => writeFileSync(home + '/' + name, body, { mode: 0o600 });
  save(
    'operator.json',
    JSON.stringify({ host, port, database, password, connectionTimeoutMillis: 3000 }),
  );
  const options = {
    cwd: home,
    env: { HOME: home, PATH: process.env.PATH },
    encoding: 'utf8',
    timeout: 15000,
  };
  for (const file of ['host', 'client'])
    execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', file], options);
  save('known', 'lab32 ' + readFileSync(home + '/host.pub', 'utf8'));
  save(
    'sshd.conf',
    [
      'HostKey ' + home + '/host',
      'AuthorizedKeysFile ' + home + '/client.pub',
      'AuthenticationMethods publickey',
      'PasswordAuthentication no',
      'DisableForwarding yes',
      'PermitTTY no',
      'PermitUserRC no',
      'ForceCommand ' + process.execPath + ' ' + admin + ' ' + home + '/operator.json',
      '',
    ].join('\n'),
  );
  return (command, expected = 0) => {
    const { status, stdout } = spawnSync(
      'ssh',
      [
        '-F',
        '/dev/null',
        '-i',
        home + '/client',
        '-o',
        'IdentitiesOnly=yes',
        '-o',
        'BatchMode=yes',
        '-o',
        'StrictHostKeyChecking=yes',
        '-o',
        'UserKnownHostsFile=' + home + '/known',
        '-o',
        'ProxyCommand=/usr/sbin/sshd -i -f ' + home + '/sshd.conf',
        'lab32',
        command,
      ],
      options,
    );
    assert.equal(status, expected, 'SSH command status');
    return stdout.trim();
  };
}
