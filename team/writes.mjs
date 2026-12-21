import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { query, report } from './write-command.mjs';

const command = process.env.SSH_ORIGINAL_COMMAND ?? process.argv.slice(2).join(' ');
let sql;
try {
  sql = query(command);
} catch {
  console.error('status | pause N | resume N | observe N');
  process.exit(2);
}
try {
  // Use the existing live project only. Never create a password, volume, or service.
  const result = spawnSync(
    'docker',
    [
      'compose',
      '--env-file',
      '.local/toast-private.env',
      '-p',
      'toast-private',
      '-f',
      'compose.yaml',
      'exec',
      '-T',
      'db',
      'psql',
      '-X',
      '-qAt',
      '-v',
      'ON_ERROR_STOP=1',
      '-U',
      'lab',
      '-d',
      'lab',
    ],
    {
      cwd: fileURLToPath(new URL('../', import.meta.url)),
      input: "set statement_timeout='5s';\n" + sql + ';\n',
      timeout: 15000,
      encoding: 'utf8',
      maxBuffer: 65536,
    },
  );
  if (result.status !== 0) throw Error('unknown');
  const { line, code } = report(result.stdout, command);
  console.log(line);
  process.exitCode = code;
} catch {
  console.error(
    command.startsWith('observe ')
      ? '관찰 결과 미확인. status로 상태를 다시 확인하세요.'
      : '전환 결과 미확인. status로 상태를 다시 확인하세요.',
  );
  process.exitCode = 1;
}
