import assert from 'node:assert/strict';
import { spawn, execFileSync, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, writeFileSync, readFileSync, rmSync, chmodSync, appendFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { cluster } from '../8/cluster.mjs';
import { availablePort } from '../40/startup.mjs';
import { until } from '../74/events.mjs';
import { assemble, git, receiver } from '../126/assemble.mjs';
import { initial } from '../170/gate.mjs';
import { plan } from '../170/check.mjs';
import { pin, stamp } from '../181/binding.mjs';
import { install } from './install.mjs';

const mode = process.argv[2];
const windowMode = ['before-window', 'window'].includes(mode);
assert(windowMode || [undefined, 'normal', 'lost'].includes(mode));
const pack = assemble();
const file = (name) => join(pack, name);
const put = (name, body, mode = 0o600) => {
  mkdirSync(dirname(file(name)), { recursive: true });
  writeFileSync(file(name), body, { mode });
};
const read = (name) => readFileSync(file(name), 'utf8');
try {
  const before = read('team/api.mjs');
  const service = install(pack);
  if (mode !== 'before-window') {
    const { installWindow } = await import('../199/install.mjs');
    installWindow(pack);
  }
  assert.equal(service.restart, 'no');
  for (const item of [
    './.local/launch:/run/launch:ro',
    './.local/launch-state:/run/launch-state:rw',
    './experiments:/opt/experiments:ro',
  ])
    assert(service.volumes.includes(item));
  for (const name of ['experiments/10/mention.mjs', 'experiments/130/fixture.mjs'])
    put(name, git(process.cwd(), 'show', receiver + ':' + name));
  put('experiments/196/transport.mjs', readFileSync(new URL('./transport.mjs', import.meta.url)));
  if (mode) {
    put('experiments/197/events.mjs', readFileSync(new URL('../197/events.mjs', import.meta.url)));
    appendFileSync(
      file('experiments/196/transport.mjs'),
      `
import {config} from '../130/fixture.mjs';
import {exercise} from '../197/events.mjs';
exercise({config,ids,rows,log,mode:process.env.LAB_MODE,file:process.env.LAB_INPUT});`,
    );
  }
  const fixture = await import(pathToFileURL(file('experiments/130/fixture.mjs')));
  const team = fixture.raw(fixture.config);
  const bind = '.local/launch/',
    state = '.local/launch-state/';
  const data = plan(Date.now());
  const raw = JSON.stringify(data);
  const token = pin(
    () => raw,
    () => team,
    () => Date.parse(data.start),
  );
  put(bind + 'pin', token);
  put(bind + 'team.env', team);
  put(bind + 'credit.json', raw);
  put(state + 'runtime-state.json', JSON.stringify(initial()));
  put('trace', '');
  put('bin/docker', '#!/bin/sh\necho docker >> "$LAB_TRACE"\n', 0o700);
  execFileSync('npm', ['ci', '--ignore-scripts', '--offline', '--no-audit', '--no-fund'], {
    cwd: pack,
    stdio: 'ignore',
  });
  const count = (what) =>
    read('trace')
      .split('\n')
      .filter((x) => x === what).length;
  put('empty.sql', 'select 1;');
  await cluster(async ({ pool, home, config }) => {
    const translate = (s) =>
      s
        .replaceAll('/opt/team.json', file('workflows/team.json'))
        .replaceAll('/opt/', pack + '/')
        .replaceAll('/run/launch', file('.local/launch'));
    for (const name of [
      'team/api.mjs',
      'team/nodes/TeamTrigger.node.js',
      'team/nodes/Team.node.js',
      'experiments/196/supervise.mjs',
    ]) {
      const code = translate(read(name))
        .replace(/host:\s*'db'/, "host:'127.0.0.1',port:" + config.port)
        .replace(/database:\s*'lab'/, "database:'postgres'")
        .replace(/user:\s*'lab'/, "user:'lab8'");
      put(name, code);
    }
    const env = {
      ...service.environment,
      PATH: file('bin') + ':' + process.env.PATH,
      HOME: home,
      LAB_MOCK: '0',
      LAB_PASSWORD: config.password,
      LAB_TRACE: file('trace'),
      LAB_MODE: mode,
      LAB_INPUT: file('message'),
      N8N_USER_FOLDER: home,
      N8N_COMMUNITY_PACKAGES_ENABLED: 'false',
      N8N_PUBLIC_API_DISABLED: 'true',
      N8N_CUSTOM_EXTENSIONS: file('team/nodes'),
      N8N_LISTEN_ADDRESS: '127.0.0.1',
      N8N_PORT: String(await availablePort('127.0.0.1')),
      N8N_RUNNERS_BROKER_LISTEN_ADDRESS: '127.0.0.1',
      N8N_RUNNERS_BROKER_PORT: String(await availablePort('127.0.0.1')),
      NODE_OPTIONS: '--import=' + file('experiments/196/transport.mjs'),
      LAUNCH_EXPECTED: stamp(token),
    };
    const opts = { env, cwd: pack, timeout: 300000 };
    // Compare requests from the same candidate before and after installing the runtime check.
    put('team/before.mjs', before.replace('/run/secrets/team', file(bind + 'team.env')));
    for (const [module, allowed] of [
      ['before', true],
      ['api', false],
    ]) {
      const request = spawnSync(
        process.execPath,
        [
          '--input-type=module',
          '-e',
          `
        import {slack} from './team/${module}.mjs';
        import {appendFileSync} from 'node:fs';
        appendFileSync('.local/launch/team.env','\\n');
        try{await slack('auth.test');process.exitCode=20}
        catch(e){if(e.message!=='Receiver stopped')throw e;process.exitCode=21}
      `,
        ],
        opts,
      );
      assert.equal(request.status, allowed ? 20 : 21);
      assert.equal(count('read'), allowed ? 1 : 0);
      put('trace', '');
      put(bind + 'team.env', team);
    }
    assert.equal(read(state + 'target-stop'), 'paused');
    console.log('reads after target change: original 1, guarded 0');
    // Independent startup scenario.
    rmSync(file(state + 'target-stop'));
    put(state + 'runtime-state.json', JSON.stringify(initial()));
    const host = () => spawnSync(process.execPath, ['team/lab.mjs', 'live'], opts).status;
    const shell = translate(service.command[0].replaceAll('$$', '$'));
    for (const marker of ['idle-stop', 'target-stop']) {
      put(state + marker, 'pending');
      assert.equal(host(), 1);
      rmSync(file(state + marker));
    }
    assert.equal(count('read'), 0);
    assert.equal(host(), 0);
    assert.equal(count('docker'), 1);
    assert.equal(count('read'), 6);
    console.log('host: pending markers denied, 6 reads, 1 simulated launch');
    chmodSync(file(bind + 'team.env'), 0o400);
    const child = spawn(service.entrypoint[0], [...service.entrypoint.slice(1), shell], {
      ...opts,
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let exited = false;
    const done = once(child, 'close').then(([code]) => {
      exited = true;
      return code;
    });
    child.stdout.resume();
    child.stderr.resume();
    try {
      await until('connection', () => exited || count('open') > 0, 95000);
      assert(!exited);
      assert.equal(count('open'), 1);
      assert.equal(
        (await pool.query('select switch_approvals(1,false) as result')).rows[0].result,
        'enabled 2',
      );
      console.log('worker: connected, approvals enabled');
      if (mode) {
        const { check } = windowMode
          ? await import('../199/check.mjs')
          : await import('../197/check.mjs');
        await check({
          pool,
          file: env.LAB_INPUT,
          config: fixture.config,
          count,
          mode,
          observe: data.observe,
        });
      }
      chmodSync(file(bind + 'team.env'), 0o600);
      appendFileSync(file(bind + 'team.env'), '\n');
      await until('exit', () => exited, 30000);
      assert.equal(await done, 0);
      const { rows } = await pool.query('select paused,revision::int from bot_write_control');
      assert.deepEqual(rows, [{ paused: true, revision: 3 }]);
      assert.equal(count('close'), 1);
      assert.equal(count('write'), 0);
      const expected = windowMode ? (mode === 'before-window' ? 3 : 1) : mode ? 4 : 0;
      assert.equal(count('post-attempt'), expected);
      assert.equal(count('post'), expected);
      assert.equal(count('patch'), mode && !windowMode ? 1 : 0);
      assert.equal(JSON.parse(read(state + 'runtime-state.json')).plan, null);
      put(bind + 'team.env', team);
      const before = count('read');
      assert.equal(host(), 1);
      assert.equal(count('read'), before);
      assert.equal(count('docker'), 1);
      console.log('stop: 1 close, 0 additional changes, paused 3, old plan rejected before reads');
    } finally {
      if (!exited) {
        try {
          process.kill(-child.pid, 'SIGKILL');
        } catch {}
        await done;
      }
    }
  }, file('empty.sql'));
} finally {
  rmSync(pack, { recursive: true, force: true });
}
