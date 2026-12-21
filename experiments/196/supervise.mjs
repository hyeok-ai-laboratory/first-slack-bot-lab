import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';
import { inputs } from './runtime.mjs';
import { watch } from '../183/watch.mjs';

async function pause() {
  const db = new pg.Client({
    host: 'db',
    user: 'lab',
    database: 'lab',
    password: process.env.LAB_PASSWORD,
    connectionTimeoutMillis: 4000,
    statement_timeout: 15000,
  });
  try {
    await db.connect();
    const {
      rows: [row],
    } = await db.query('select revision from public.bot_write_control where singleton');
    const {
      rows: [result],
    } = await db.query('select public.switch_approvals($1,true) as status', [row.revision]);
    return result.status === 'paused ' + (BigInt(row.revision) + 1n);
  } finally {
    await db.end();
  }
}

async function run(dir) {
  const home = dir + '-state';
  const binding = inputs(dir, process.env.LAUNCH_EXPECTED);
  binding.check();
  const { plan } = JSON.parse(readFileSync(join(home, 'runtime-state.json'), 'utf8'));
  let closing = false;
  const child = spawn('n8n', ['start'], { stdio: 'inherit' });
  const ended = new Promise((resolve) => {
    child.once('error', () => resolve(false));
    child.once('close', (code, signal) => {
      closing = true;
      resolve(code === 0 || signal === 'SIGTERM');
    });
  });
  const monitor = watch(home, plan, {
    creditDir: dir,
    current: (value) => !closing && binding.current(value),
    async stop() {
      if (child.exitCode == null && child.signalCode == null) child.kill('SIGTERM');
      const timer = setTimeout(() => child.kill('SIGKILL'), 15000);
      try {
        return await ended;
      } finally {
        clearTimeout(timer);
      }
    },
    pause,
  });
  const stop = () => {
    closing = true;
  };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
  try {
    await monitor.wait();
  } finally {
    process.off('SIGTERM', stop);
    process.off('SIGINT', stop);
  }
}
run(process.argv[2]).catch(() => {
  console.error('Receiver stop unconfirmed');
  process.exitCode = 1;
});
