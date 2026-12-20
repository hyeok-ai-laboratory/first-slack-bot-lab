import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import flow from '../../workflows/approval-recovery.json' with { type: 'json' };
import { cluster, seed } from './cluster.mjs';

await cluster(async ({ home, config, pool }) => {
  await seed(pool, 'sample');
  const password = randomBytes(24).toString('hex');
  await pool.query("alter role workflow password '" + password + "'");
  const { host, port, database } = config;
  const credential = {
    id: 'LabApprovalLocal',
    name: 'Temporary lab',
    type: 'postgres',
    data: { host, port, database, user: 'workflow', password, ssl: 'disable' },
  };
  const id = 'ApprovalLabTest8';
  const nodes = flow.nodes.filter((n) => n.type === 'n8n-nodes-base.postgres');
  assert.equal(flow.active, false);
  assert.equal(nodes.length, 2);
  for (const node of nodes)
    node.credentials = { postgres: { id: credential.id, name: credential.name } };
  function cli(...args) {
    return execFileSync('n8n', args, {
      cwd: home,
      timeout: 120000,
      encoding: 'utf8',
      env: {
        HOME: home,
        PATH: process.env.PATH,
        N8N_USER_FOLDER: home,
        DB_TYPE: 'sqlite',
        N8N_LISTEN_ADDRESS: '127.0.0.1',
        N8N_DIAGNOSTICS_ENABLED: 'false',
        N8N_VERSION_NOTIFICATIONS_ENABLED: 'false',
        N8N_TEMPLATES_ENABLED: 'false',
      },
    });
  }
  const creds = join(home, 'connections.json');
  writeFileSync(creds, JSON.stringify([credential]), { mode: 0o600 });
  try {
    cli('import:credentials', '--input=' + creds);
  } finally {
    rmSync(creds, { force: true });
  }
  const file = join(home, 'flow.json');
  writeFileSync(file, JSON.stringify({ ...flow, id }));
  cli('import:workflow', '--input=' + file);
  for (const outcome of ['applied', 'already_applied']) {
    const raw = cli('execute', '--id=' + id, '--rawOutput');
    const start = raw.search(/^\{/m);
    assert.ok(start >= 0);
    const execution = JSON.parse(raw.slice(start));
    assert.equal(execution.status, 'success');
    const result = execution.data.resultData;
    const [decision, receipt] = nodes.map((n) => result.runData[n.name][0].data.main[0][0].json);
    assert.equal(decision.outcome, outcome);
    assert.deepEqual(receipt, { state: 'applied', status: '진행', revision: 2, verified: true });
    console.log('n8n', outcome, receipt);
  }
});
