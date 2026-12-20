import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import flow from '../../workflows/meeting-evidence.json' with { type: 'json' };
import { evaluateBatch, fixture } from './scenario.mjs';

const home = mkdtempSync(join(tmpdir(), 'meeting-lab-'));
const file = join(home, 'workflow.json');
const id = 'MeetingLabTest04';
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
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0].json.outcomes, evaluateBatch(fixture()));
  console.log(
    'n8n 실행 일치',
    rows[0].json.outcomes.map((row) => row.result),
  );
} finally {
  rmSync(home, { recursive: true, force: true });
}
