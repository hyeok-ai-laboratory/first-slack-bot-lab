import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import YAML from 'yaml';
import { install as launch } from '../181/install.mjs';

function replace(source, before, after) {
  assert.equal(source.split(before).length, 2, 'unexpected candidate');
  return source.replace(before, () => after);
}

// Only used by the disposable candidate experiment.
export function install(pack) {
  const service = launch(pack);
  const read = (file) => readFileSync(join(pack, file), 'utf8');
  const write = (file, body) => writeFileSync(join(pack, file), body);
  for (const file of ['183/watch.mjs', '196/runtime.mjs', '196/supervise.mjs']) {
    const path = join(pack, 'experiments', file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, readFileSync(new URL('../' + file, import.meta.url)), {
      flag: 'wx',
      mode: 0o600,
    });
  }
  const entry = 'experiments/181/start.mjs';
  write(
    entry,
    "import {clear} from '../196/runtime.mjs';\n" +
      replace(
        read(entry),
        "runtime: receiver(dir + '-state', Date.now, dir),",
        "runtime: (()=>{const run=receiver(dir+'-state',Date.now,dir);return ()=>clear(dir+'-state') && run()})(),",
      ),
  );
  const file = 'team/api.mjs';
  let api = replace(read(file), "readFileSync('/run/launch/team.env', 'utf8')", 'check()');
  api = replace(
    api,
    'const secret = mock',
    `import {inputs} from '../experiments/196/runtime.mjs';
export const check=mock?()=>{}:inputs('/run/launch',env.LAUNCH_EXPECTED).check;
const secret = mock`,
  );
  api = replace(
    api,
    'const response = await fetch(url,',
    'check();\n  const response = await fetch(url,',
  );
  write(file, api);
  let socket = replace(
    read('team/socket.mjs'),
    'pool, cfg, init, slack, mock, channelOnly',
    'pool, cfg, init, slack, mock, channelOnly, check',
  );
  for (const point of [
    'const ws = (socket = new WebSocket(url));',
    'const msg = JSON.parse(data);',
    'ws.send(JSON.stringify({ envelope_id: msg.envelope_id }));',
  ])
    socket = replace(socket, point, 'check();\n' + point);
  write('team/socket.mjs', socket);
  service.command[0] = replace(
    service.command[0],
    'exec n8n start',
    'if [ "$$LAB_MOCK" = "1" ]; then exec n8n start; fi\nexec node /opt/experiments/196/supervise.mjs /run/launch',
  );
  service.restart = 'no';
  service.stop_grace_period = '40s';
  const compose = YAML.parse(read('compose.yaml'));
  compose.services.n8n = service;
  write('compose.yaml', YAML.stringify(compose));
  return service;
}
