import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
  constants,
  fstatSync,
  readFileSync,
  existsSync,
  statSync,
  openSync,
  closeSync,
  mkdirSync,
  writeFileSync,
} from 'node:fs';
import { devNull } from 'node:os';
import { resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { inspect } from '../experiments/163/check.mjs';
import { readSettings } from '../team/target.mjs';

const action = process.argv[2];
const mock = action === 'test';
const pause = action === 'pause';
const root = resolve(process.env.TOAST_HOME || '.local');
const project = mock ? 'toast-test-' + randomBytes(6).toString('hex') : 'toast-private';
const env = {
  ...process.env,
  LAB_MOCK: mock ? '1' : '0',
  TEAM_FILE: mock || pause ? './team/schema.sql' : resolve(root, 'team.env'),
};
const capture = (command, args) => execFileSync(command, args, { env, encoding: 'utf8' }).trim();
const head = pause ? null : capture('git', ['rev-parse', 'HEAD']);
if (
  ['test', 'deploy'].includes(action) &&
  !['pg', 'ws'].every((name) => existsSync('node_modules/' + name + '/package.json'))
)
  throw Error('Run npm ci --ignore-scripts in the selected worktree');
if (!mock) {
  if (!['status', 'deploy', 'pause'].includes(action))
    throw Error('test | status | deploy SHA | pause');
  if (!process.env.TOAST_HOME || process.platform !== 'linux')
    throw Error('Set TOAST_HOME on the Linux VM');
}
// Pin one private plan throughout deploy. A changed plan requires a fresh invocation.
function checkCredit(expected) {
  let fd;
  try {
    fd = openSync(
      resolve(root, 'credit.json'),
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
    const info = fstatSync(fd);
    if (info.isFile() && !(info.mode & 0o077)) {
      const raw = readFileSync(fd, 'utf8');
      const plan = JSON.parse(raw);
      const start = Date.parse(plan.start);
      const now = Date.now();
      if (
        (expected === undefined || raw === expected) &&
        inspect(raw, start) === 'within-input-bounds' &&
        start <= now &&
        now < Date.parse(plan.stop)
      )
        return raw;
    }
  } catch {
    // Suppress paths and parse errors containing financial input.
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
  throw Error('Deployment credit check failed');
}
const credit = action === 'deploy' ? checkCredit() : null;

// Compose still interpolates required fields for stop. Never open real credentials to pause.
if (mock || pause) env.LAB_PASSWORD = randomBytes(32).toString('hex');
else {
  const passwordFile = resolve(root, 'toast-private.env');
  for (const f of [passwordFile, env.TEAM_FILE]) {
    if (!statSync(f).isFile() || statSync(f).mode & 0o077)
      throw Error('Require private files (0600)');
  }
  env.LAB_PASSWORD = readFileSync(passwordFile, 'utf8')
    .trim()
    .match(/^LAB_PASSWORD=([a-f0-9]{64})$/)?.[1];
  if (!env.LAB_PASSWORD) throw Error('Check database settings');
  readSettings(readFileSync(env.TEAM_FILE, 'utf8'));
}

const base = [
  'compose',
  '--env-file',
  mock || pause ? devNull : resolve(root, 'toast-private.env'),
  '-p',
  project,
  '-f',
  'compose.yaml',
];
if (mock) base.push('-f', 'team/mock.yaml');
const run = (...args) => execFileSync('docker', [...base, ...args], { env, stdio: 'inherit' });
const query = (sql) =>
  capture('docker', [
    ...base,
    'exec',
    '-T',
    'db',
    'psql',
    '-U',
    'lab',
    '-At',
    '-v',
    'ON_ERROR_STOP=1',
    '-c',
    sql,
  ]);
const health =
  "select connected and boot=pg_postmaster_start_time() and observed>now()-interval '30 seconds' from socket_health";
async function ready(mock, previous) {
  if (mock) {
    // One process polls the fake socket without competing with n8n startup.
    run(
      'exec',
      '-T',
      'fixture',
      'node',
      '--input-type=module',
      '-e',
      `
      import {setTimeout as sleep} from 'node:timers/promises';
      const end=Date.now()+720000;
      while(Date.now()<end){
        try{
          const response=await fetch('http://fixture:8080/control',{method:'POST',body:'{}',signal:AbortSignal.timeout(5000)});
          if((await response.json()).connected===1)process.exit(0);
        }catch{/* fixture starting */}
        await sleep(2000);
      }
      throw Error('Mock socket not ready');
    `,
    );
    return;
  }
  const end = Date.now() + 720000;
  while (Date.now() < end) {
    await sleep(8000);
    checkCredit(credit);
    try {
      if (query(health + ' where generation>' + previous) === 't') return;
    } catch {
      /* wait for startup */
    }
  }
  throw Error('Socket not ready');
}
if (action === 'status') {
  run('ps');
  console.log(
    'release',
    readFileSync(resolve(root, 'release'), 'utf8').trim(),
    'connected',
    query(health),
    'active reservations',
    query('select count(*) from reservations where active'),
  );
} else if (pause) run('stop', 'n8n');
else {
  if (capture('git', ['status', '--porcelain'])) throw Error('Require clean release');
  console.log(project, head);
  if (mock) {
    try {
      run('up', '-d');
      await ready(true);
      for (const file of ['check', 'task-check', 'schedule-check'])
        run('exec', '-T', 'fixture', 'node', 'team/' + file + '.mjs', '1');
    } finally {
      run('down', '-v');
    }
    if (process.env.TOAST_HOME)
      writeFileSync(resolve(root, 'verified-' + head), head, { mode: 0o600 });
  } else {
    if (
      process.argv[3] !== head ||
      !existsSync(resolve(root, 'verified-' + head)) ||
      readFileSync(resolve(root, 'verified-' + head), 'utf8') !== head
    )
      throw Error('Test and pin the exact commit first');
    checkCredit(credit);
    const current = resolve(root, 'release');
    if (existsSync(current)) {
      run('stop', 'n8n');
      const backup = resolve(root, 'backups');
      mkdirSync(backup, { recursive: true, mode: 0o700 });
      const fd = openSync(resolve(backup, Date.now() + '.dump'), 'wx', 0o600);
      try {
        execFileSync(
          'docker',
          [...base, 'exec', '-T', 'db', 'pg_dump', '-U', 'lab', '-Fc', 'lab'],
          { env, stdio: ['ignore', fd, 'inherit'] },
        );
      } finally {
        closeSync(fd);
      }
    }
    checkCredit(credit);
    run('up', '-d', '--wait', 'db');
    const previous = query('select coalesce(max(generation),0) from socket_health');
    if (!/^\d+$/.test(previous)) throw Error('Restore the existing lab database first');
    checkCredit(credit);
    try {
      run('up', '-d', '--no-deps', '--force-recreate', 'n8n');
      checkCredit(credit);
      await ready(false, previous);
      checkCredit(credit);
      writeFileSync(current, head + '\n', { mode: 0o600 });
      console.log('connected', head);
    } catch (error) {
      run('stop', 'n8n');
      throw error;
    }
  }
}
