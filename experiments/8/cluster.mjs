import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { availablePort, startupCause } from '../40/startup.mjs';
import { randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';

const pgConfig = spawnSync('pg_config', ['--bindir'], { encoding: 'utf8' }).stdout?.trim();
const bin = process.env.PATH.split(':')
  .concat(pgConfig || [])
  .find(
    (dir) =>
      dir.startsWith('/') &&
      ['initdb', 'pg_ctl', 'postgres'].every((file) => existsSync(join(dir, file))),
  );
export const available = Boolean(bin);
export async function cluster(run, schema = new URL('./approval.sql', import.meta.url)) {
  if (!available) throw Error('PostgreSQL server binaries required');
  const home = mkdtempSync(join(tmpdir(), 'approval-'));
  const data = join(home, 'data');
  const password = randomBytes(24).toString('hex');
  const config = {
    host: '127.0.0.1',
    user: 'lab8',
    database: 'postgres',
    password,
    ssl: false,
    connectionTimeoutMillis: 5000,
  };
  // Pool.end() can resolve before the underlying clients emit their end events.
  const closing = new Set();
  function openPool() {
    const pool = new pg.Pool(config);
    pool.on('connect', (client) => {
      const done = new Promise((resolve) => client.once('end', resolve));
      closing.add(done);
      done.then(() => closing.delete(done));
    });
    return pool;
  }
  let pool;
  async function stop() {
    await pool?.end();
    pool = undefined;
    await Promise.all(closing);
    if (started) ctl('stop', '-m', 'fast');
    started = false;
  }

  const env = { PATH: bin + ':' + process.env.PATH, HOME: home, LC_ALL: 'C' };
  const ctl = (...args) =>
    execFileSync(join(bin, 'pg_ctl'), ['-D', data, '-w', ...args], {
      cwd: home,
      env,
      stdio: 'pipe',
    });
  let started = false;
  try {
    writeFileSync(join(home, 'pw'), password + '\n', { mode: 0o600 });
    execFileSync(
      join(bin, 'initdb'),
      [
        '-D',
        data,
        '-U',
        config.user,
        '-A',
        'scram-sha-256',
        '--pwfile=pw',
        '-E',
        'UTF8',
        '--no-locale',
      ],
      { cwd: home, env },
    );
    rmSync(join(home, 'pw'));
    // Release the OS-selected port immediately before startup. A race is
    // still possible. Keep the same endpoint across every restart.
    config.port = await availablePort(config.host);
    let attempt = 0;
    function start() {
      const log = 'db-' + ++attempt + '.log';
      try {
        ctl('-l', log, '-o', '-h 127.0.0.1 -c unix_socket_directories= -p ' + config.port, 'start');
      } catch {
        throw Error(
          'PostgreSQL ' +
            (attempt === 1 ? 'start' : 'restart') +
            ' failed: ' +
            startupCause(join(home, log)),
        );
      }
      started = true;
      pool = openPool();
    }
    start();
    await pool.query(readFileSync(schema, 'utf8'));
    async function restart() {
      await stop();
      start();
      return pool;
    }
    await run({ pool, home, config, restart });
  } finally {
    await stop();
    rmSync(home, { recursive: true, force: true });
  }
}

export async function seed(pool, id) {
  await pool.query("insert into lab8.note values ($1,1,true,$1::text || ' → 진행')", [id]);
  await pool.query("insert into lab8.task values ($1,1,'대기')", [id]);
  await pool.query("insert into lab8.proposal values ($1,'reviewer',$1,1,$1,1,'대기','진행')", [
    id,
  ]);
}
