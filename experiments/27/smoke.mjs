import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import flow from '../../workflows/notion-boundary.json' with { type: 'json' };
import { pinned } from './boundary.mjs';

const home = mkdtempSync(join(tmpdir(), 'boundary-lab-'));
const file = join(home, 'workflow.json');
const id = 'BoundaryLabTest27';
function n8n(...args) {
  return execFileSync('n8n', args, {
    cwd: home,
    encoding: 'utf8',
    timeout: 90000,
    env: {
      PATH: process.env.PATH,
      HOME: home,
      N8N_USER_FOLDER: home,
      DB_TYPE: 'sqlite',
      N8N_DIAGNOSTICS_ENABLED: 'false',
      N8N_VERSION_NOTIFICATIONS_ENABLED: 'false',
      N8N_TEMPLATES_ENABLED: 'false',
      N8N_LOG_LEVEL: 'info',
      N8N_LISTEN_ADDRESS: '127.0.0.1',
    },
  });
}
try {
  assert.equal(flow.active, false);
  writeFileSync(file, JSON.stringify({ ...flow, id }));
  n8n('import:workflow', '--input=' + file);
  const output = n8n('execute', '--id=' + id, '--rawOutput');
  const start = output.search(/^\{/m);
  assert.ok(start >= 0, 'n8n 실행 JSON 누락');
  const execution = JSON.parse(output.slice(start));
  assert.equal(execution.status, 'success');
  const result = execution.data.resultData;
  const last = flow.nodes.find((n) => n.id === 'filter').name;
  assert.equal(result.lastNodeExecuted, last);
  const rows = result.runData[last][0].data.main[0];
  const source = flow.nodes.find((n) => n.id === 'sample').name;
  const inputs = result.runData[source][0].data.main[0];
  const normalize = (x) => x.toLowerCase().replaceAll('-', '');
  const cfg = pinned();
  const baseline = inputs.filter(
    ({ json }) =>
      normalize(json.note.id) === normalize(cfg.note) &&
      normalize(json.task.id) === normalize(cfg.task),
  );
  assert.equal(baseline.length, 9);
  assert.equal(rows.length, 9);
  for (const [i, item] of rows.entries())
    assert.deepEqual(item.json, { inScope: i === 0 || i === 8 });
  console.log('ID 일치', baseline.length, '소속 확인 2건, 거부 7건');
} finally {
  rmSync(home, { recursive: true, force: true });
}
