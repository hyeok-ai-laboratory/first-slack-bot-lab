import { initial } from '../170/gate.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import YAML from 'yaml';
import { assemble, git, receiver } from '../126/assemble.mjs';
import { clock, sample as budget } from '../163/sample.mjs';
import { pin, stamp } from './binding.mjs';
import { install } from './install.mjs';

const pack = assemble();
try {
  function put(file, body, mode = 0o600) {
    const target = join(pack, file);
    mkdirSync(dirname(target), { recursive: true, mode: 0o700 });
    writeFileSync(target, body, { mode });
  }
  const read = (file) => readFileSync(join(pack, file), 'utf8');
  for (const file of ['experiments/10/mention.mjs', 'experiments/130/fixture.mjs'])
    put(file, git(process.cwd(), 'show', receiver + ':' + file));
  const { raw, config, sample } = await import(
    pathToFileURL(join(pack, 'experiments/130/fixture.mjs'))
  );
  const original = raw(config);
  const cost = budget();
  const active = Date.parse(cost.observe) + 30000;
  const other = pin(
    () => JSON.stringify(cost),
    () => original + '\n',
    () => clock,
  );
  const binding = pin(
    () => JSON.stringify(cost),
    () => original,
    () => clock,
  );
  const dir = '.local/launch/';
  const bin = join(pack, 'bin');
  put('bin/node', '#!/bin/sh\nexec "' + process.execPath + '" "$@"\n', 0o700);
  put('bin/docker', '#!/bin/sh\necho "$@" >> calls\n', 0o700);
  put(
    'bin/n8n',
    `#!/bin/sh
echo "$@" >> calls
if [ "$1" = "import:workflow" ] && [ "$FAULT" = "import" ]; then echo '{}' > .local/launch/credit.json; fi
if [ "$1" = "publish:workflow" ] && [ "$FAULT" = "publish" ]; then echo invalid > .local/launch/team.env; fi
`,
    0o700,
  );
  const isFile = (p) => existsSync(join(pack, p));
  function run(action, fault, n, expected) {
    for (const item of ['calls', 'reads', dir + 'credit.json'])
      rmSync(join(pack, item), { force: true });
    if (!['restored', 'again', 'lost'].includes(fault))
      put('.local/launch-state/runtime-state.json', JSON.stringify(initial()));
    const d = budget();
    if (fault === 'over') d.monthly['2030-12'].existingKrw++;
    if (fault === 'replaced') d.balanceKrw++;
    if (!['missing', 'lost'].includes(fault)) put(dir + 'credit.json', JSON.stringify(d));
    put(dir + 'pin', fault === 'swap' ? other : binding);
    put(dir + 'team.env', ['target', 'swap'].includes(fault) ? original + '\n' : original);
    put('.local/team.env', original);
    const rows = sample();
    if (fault === 'audience') rows[2].members.push('UOTHER');
    put(
      'fake.mjs',
      `
 import {appendFileSync,writeFileSync} from 'node:fs';
 Date.now=()=>${fault === 'expired' ? Date.parse(d.stop) : active};
 let reads=0; const rows=${JSON.stringify(rows)};
 globalThis.fetch=async (url,options)=>{
  if(options.body||!['GET','POST'].includes(options.method)||!rows.length)throw Error('Unexpected transport');
  appendFileSync('reads','.'); reads++;
  if(process.env.FAULT==='during'&&reads===2)appendFileSync('.local/launch/team.env','\\n');
  if(process.env.FAULT==='last'&&reads===6)writeFileSync('.local/launch/credit.json','{}');
  return Response.json(rows.shift());
 };
`,
    );
    const service = YAML.parse(read('compose.yaml')).services.n8n;
    const inside = action === 'container';
    const shell = service.command[0]
      .replaceAll('$$', '$')
      .replaceAll('/opt/', pack + '/')
      .replaceAll('/run/launch', '.local/launch')
      .replaceAll('/run/secrets/team', '.local/team.env');
    const r = spawnSync(
      inside ? service.entrypoint[0] : process.execPath,
      inside ? [...service.entrypoint.slice(1), shell] : ['team/lab.mjs', action],
      {
        cwd: pack,
        env: {
          PATH: bin,
          LAB_MOCK: '0',
          LAUNCH_EXPECTED: inside ? stamp(binding) : '',
          FAULT: fault,
          NODE_OPTIONS: '--import=' + join(pack, 'fake.mjs'),
        },
        encoding: 'utf8',
        timeout: 12000,
      },
    );
    assert.equal(r.error, undefined);
    const log = (file) => (isFile(file) ? read(file) : '');
    const calls = log('calls')
      .trim()
      .split('\n')
      .filter(Boolean)
      .map((line) =>
        line.startsWith('compose ') ? (line.endsWith(' down') ? 'down' : 'up') : line.split(' ')[0],
      );
    const ok = expected.at(-1) === 'start' || expected.includes('up') || expected.includes('down');
    assert.equal(r.status, ok ? 0 : 1, action + ' ' + fault);
    assert.equal((r.stderr + r.stdout).trim(), ok ? '' : 'Launch blocked');
    assert.equal(log('reads').length, n);
    assert.deepEqual(calls, expected);
    console.log(action, fault, 'reads', n, 'calls', calls.join(',') || 'none');
  }
  console.log('original');
  run('live', 'missing', 6, ['up']);
  run('container', 'missing', 6, ['import:workflow', 'publish:workflow', 'start']);
  const service = install(pack);
  assert.equal(service.environment.LAUNCH_EXPECTED, '${LAUNCH_EXPECTED:-}');
  assert(service.volumes.includes('./.local/launch:/run/launch:ro'));
  console.log('guarded');
  for (const action of ['live', 'container']) {
    for (const fault of ['missing', 'over', 'expired', 'replaced', 'target'])
      run(action, fault, 0, []);
    run(action, 'during', 2, []);
    run(action, 'last', 6, []);
    run(action, 'audience', 3, []);
  }
  run('live', 'ok', 6, ['up']);
  run('container', 'swap', 0, []);
  run('container', 'import', 6, ['import:workflow']);
  run('container', 'publish', 6, ['import:workflow', 'publish:workflow']);
  run('container', 'ok', 6, ['import:workflow', 'publish:workflow', 'start']);
  run('container', 'again', 6, ['import:workflow', 'publish:workflow', 'start']);
  run('container', 'lost', 0, []);
  run('container', 'restored', 0, []);
  run('stop-live', 'missing', 0, ['down']);
} finally {
  rmSync(pack, { recursive: true, force: true });
}
