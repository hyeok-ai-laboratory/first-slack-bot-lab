import { readFileSync } from 'node:fs';
import pg from 'pg';

// sshd supplies this as data. Never evaluate it as a shell command.
const command = process.env.SSH_ORIGINAL_COMMAND;
const change = /^(pause|resume) ([1-9][0-9]{0,17})$/.exec(command);
if (command !== 'status' && !change) process.exit(2);
const config = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const client = new pg.Client({ ...config, user: 'operator32', statement_timeout: 5000 });
try {
  await client.connect();
  if (change) {
    const {
      rows: [row],
    } = await client.query('select lab32.change($1,$2) as revision', [
      change[2],
      change[1] === 'pause',
    ]);
    if (!row.revision) {
      console.log('conflict');
      process.exitCode = 3;
    } else console.log(change[1] === 'pause' ? 'paused' : 'enabled', row.revision);
  } else {
    const {
      rows: [row],
    } = await client.query('select paused,revision from lab32.control');
    console.log(row.paused ? 'paused' : 'enabled', row.revision);
  }
} catch {
  console.error('상태를 확인할 수 없습니다. status로 다시 확인하세요.');
  process.exitCode = 1;
} finally {
  await client.end();
}
