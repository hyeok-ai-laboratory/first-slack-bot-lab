import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { writeFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
mkdirSync('.local', { recursive: true, mode: 0o700 });
const action = process.argv[2];
const live = ['live', 'stop-live', 'live-logs'].includes(action);
if (action === 'live') {
  const data = readFileSync('.local/team.env', 'utf8');
  for (const k of [
    'SLACK_APP_TOKEN',
    'SLACK_BOT_TOKEN',
    'SLACK_CHANNEL',
    'NOTION_TOKEN',
    'NOTION_NOTE',
    'NOTION_TASK',
  ]) {
    if (!new RegExp('^' + k + '=\\S+', 'm').test(data)) throw Error('Missing ' + k);
  }
}
const name = live ? 'toast-private' : 'toast-six';
const path = '.local/' + name + '.env';
if (!existsSync(path))
  writeFileSync(path, 'LAB_PASSWORD=' + randomBytes(32).toString('hex') + '\n', { mode: 0o600 });
const args = ['compose', '--env-file', path, '-p', name, '-f', 'compose.yaml'];
if (!live) args.push('-f', 'team/mock.yaml');
const run = (...cmd) =>
  execFileSync('docker', [...args, ...cmd], {
    stdio: 'inherit',
    env: {
      ...process.env,
      LAB_MOCK: live ? '0' : '1',
      TEAM_FILE: live ? './.local/team.env' : './team/schema.sql',
    },
  });
if (action === 'down') run('down', '-v');
else if (action === 'stop-live') run('down');
else if (['live', 'up'].includes(action)) run('up', '-d', '--force-recreate');
else if (action === 'test')
  run('exec', '-T', 'fixture', 'node', 'team/check.mjs', process.argv[3] ?? '1');
else if (['logs', 'live-logs'].includes(action)) run('logs', '--tail', '32', 'n8n');
else throw Error('up, test, logs, down or live');
