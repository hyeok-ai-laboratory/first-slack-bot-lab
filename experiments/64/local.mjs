import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { availablePort } from '../40/startup.mjs';

const host = '127.0.0.1';
export function configure(path, code, base, home, port, phase = 'after') {
  assert(
    ['before', 'after', 'tasks'].includes(phase),
    'expected before or after for PATCH, or tasks',
  );
  const replace = (original, replacement) => {
    assert(code.includes(original), 'unexpected mock source: ' + path);
    code = code.replaceAll(original, replacement);
  };
  if (path.startsWith('nodes/')) replace('/opt/team/', home + '/team/');
  if (path === 'api.mjs') {
    replace('fixture:8080', base);
    replace("host: 'db',", "host: '127.0.0.1', port:" + port + ',');
    replace("user: 'lab',", "user: 'lab8',");
    replace("database: 'lab',", "database: 'postgres',");
    replace("const mock = env.LAB_MOCK === '1';", 'const mock = true;');
  }
  if (path === 'fixture.mjs') {
    replace('fixture:8080', base);
    replace(
      'server.listen(8080);',
      'server.listen(' + Number(base.split(':')[1]) + ",'127.0.0.1');",
    );
    // Only the mock copy counts requests separately from applied writes.
    function onceOnly(original, replacement) {
      assert.equal(code.split(original).length, 2, 'unexpected mock source: ' + original);
      code = code.replace(original, replacement);
    }
    if (phase === 'tasks') {
      // Lose the task response normally and fail the immediate source check.
      const applied = 'tasks.set(key, row);';
      onceOnly(applied, applied + " if (drop) fault = 'database';");
      return code;
    }
    onceOnly('writes = 0,', 'patches = 0, writes = 0,');
    const start = "if (req.method === 'PATCH') {";
    const hold = 'if (drop) { drop = false; return; }';
    onceOnly(start, start + ' patches++; ' + (phase === 'before' ? hold : ''));
    onceOnly('return res.destroy();', 'return;');
    onceOnly('      writes,', '      patches, writes,');
  }
  return code;
}

export async function local({ home, config }, phase) {
  const ports = new Set();
  while (ports.size < 3) ports.add(await availablePort(host));
  const [api, editor, broker] = ports;
  const base = host + ':' + api;
  mkdirSync(home + '/team/nodes', { recursive: true });
  symlinkSync(resolve('node_modules'), home + '/node_modules', 'dir');
  for (const path of [
    'api.mjs',
    'approval.mjs',
    'health.mjs',
    'socket.mjs',
    'fixture.mjs',
    'schema.sql',
    'policy.mjs',
    ...(existsSync('team/progress.mjs') ? ['progress.mjs'] : []),
    'target.mjs',
    ...(phase === 'tasks' ? ['calendar.mjs', 'schedule.mjs', 'tasks.mjs', 'task-command.mjs'] : []),
    'nodes/Team.node.js',
    'nodes/TeamTrigger.node.js',
  ]) {
    const source = readFileSync('team/' + path, 'utf8');
    writeFileSync(home + '/team/' + path, configure(path, source, base, home, config.port, phase));
  }
  const opts = {
    cwd: home,
    stdio: 'ignore',
    env: {
      HOME: home,
      PATH: process.env.PATH,
      LAB_MOCK: '1',
      LAB_CHANNEL_ONLY: '1',
      LAB_PASSWORD: config.password,
      N8N_USER_FOLDER: home,
      N8N_CUSTOM_EXTENSIONS: home + '/team/nodes',
      N8N_LISTEN_ADDRESS: host,
      N8N_PORT: String(editor),
      N8N_RUNNERS_BROKER_PORT: String(broker),
      N8N_RUNNERS_BROKER_LISTEN_ADDRESS: host,
      N8N_PUBLIC_API_DISABLED: 'true',
      N8N_DIAGNOSTICS_ENABLED: 'false',
      N8N_VERSION_NOTIFICATIONS_ENABLED: 'false',
      N8N_TEMPLATES_ENABLED: 'false',
      N8N_PERSONALIZATION_ENABLED: 'false',
      N8N_COMMUNITY_PACKAGES_ENABLED: 'false',
    },
  };
  for (const args of [
    ['import:workflow', '--input=' + resolve('workflows/team.json')],
    ['publish:workflow', '--id=TeamApprovalFlow'],
  ])
    execFileSync('n8n', args, { ...opts, timeout: 120000 });
  function start(bin, args) {
    const child = spawn(bin, args, { ...opts, timeout: 240000 });
    const done = once(child, 'close');
    return async (signal = 'SIGTERM') => {
      child.kill(signal);
      const timer = setTimeout(() => child.kill('SIGKILL'), 12000);
      try {
        return await done;
      } finally {
        clearTimeout(timer);
      }
    };
  }
  return {
    publish: (id) =>
      execFileSync('n8n', ['publish:workflow', '--id=' + id], { ...opts, timeout: 120000 }),
    fixture: () => start(process.execPath, ['team/fixture.mjs']),
    worker: () => start('n8n', ['start']),
    async control(body = {}) {
      const res = await fetch('http://' + base + '/control', {
        method: 'POST',
        body: JSON.stringify(body),
        redirect: 'error',
        signal: AbortSignal.timeout(3000),
      });
      assert(res.ok);
      return res.json();
    },
  };
}
