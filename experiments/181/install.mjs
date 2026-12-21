import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import YAML from 'yaml';
function replace(s, a, b) {
  assert.equal(s.split(a).length, 2, 'unexpected candidate');
  return s.replace(a, () => b);
}
// Called only inside the temporary pack assembled by the smoke runner.
export function install(pack) {
  const read = (path) => readFileSync(join(pack, path), 'utf8');
  for (const name of ['163/check.mjs', '170/gate.mjs', '181/start.mjs', '181/binding.mjs']) {
    const path = join(pack, 'experiments', name);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, readFileSync(new URL('../' + name, import.meta.url)), {
      flag: 'wx',
      mode: 0o600,
    });
  }
  let lab = replace(
    read('team/lab.mjs'),
    "import { requireReady } from './preflight.mjs';",
    "import { requireBound,approvedStamp } from '../experiments/181/start.mjs';",
  );
  lab = replace(
    lab,
    "await requireReady('.local/team.env');",
    "process.env.LAUNCH_EXPECTED=approvedStamp('.local/launch');\nawait requireBound('.local/launch',true,process.env.LAUNCH_EXPECTED);",
  );
  lab = replace(
    lab,
    "if (action === 'down')",
    "if(action==='live')await requireBound('.local/launch',false,process.env.LAUNCH_EXPECTED);\nif (action === 'down')",
  );
  const api = replace(
    read('team/api.mjs'),
    "readFileSync('/run/secrets/team', 'utf8')",
    "readFileSync('/run/launch/team.env', 'utf8')",
  );
  const compose = YAML.parse(read('compose.yaml'));
  const service = compose.services.n8n;
  service.environment.LAUNCH_EXPECTED = '${LAUNCH_EXPECTED:-}';
  const target = '${TEAM_FILE:-./.local/team.env}:/run/secrets/team:ro';
  assert.equal(service.volumes.filter((x) => x === target).length, 1);
  service.volumes = service.volumes.filter((x) => x !== target);
  service.volumes.push(
    './.local/launch:/run/launch:ro',
    './.local/launch-state:/run/launch-state:rw',
    './experiments:/opt/experiments:ro',
  );
  let [script] = service.command;
  const old = script.split('\n').filter((x) => x.includes('await requireReady('));
  assert.equal(old.length, 1);
  const node = (full) =>
    `node --input-type=module -e "import { requireBound } from '/opt/experiments/181/start.mjs'; await requireBound('/run/launch',${full},process.env.LAUNCH_EXPECTED)"`;
  script = replace(script, old[0], node(true));
  for (const next of ['n8n publish:workflow', 'exec n8n start']) {
    const check = 'if [ "$$LAB_MOCK" != "1" ]; then ' + node(false) + '; fi';
    script = replace(script, next, check + '\n' + next);
  }
  service.command = [script];
  writeFileSync(join(pack, 'team/api.mjs'), api);
  writeFileSync(join(pack, 'team/lab.mjs'), lab);
  writeFileSync(join(pack, 'compose.yaml'), YAML.stringify(compose));
  return service;
}
