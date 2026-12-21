import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import assert from 'node:assert/strict';
export async function importFlow({ home, config, pool }, input, id, role = 'workflow') {
  assert.ok(['workflow', 'retry_worker', 'collector'].includes(role));
  const flow = structuredClone(input);
  const password = randomBytes(24).toString('hex');
  await pool.query('alter role ' + role + " password '" + password + "'");
  const { host, port, database } = config;
  const credential = {
    id: {
      workflow: 'LabTemporaryPg',
      retry_worker: 'LabTemporaryRetry',
      collector: 'LabTemporaryCollector',
    }[role],
    name: {
      workflow: 'Temporary lab',
      retry_worker: 'Temporary retry',
      collector: 'Temporary collector',
    }[role],
    type: 'postgres',
    data: { host, port, database, user: role, password, ssl: 'disable' },
  };
  const nodes = flow.nodes.filter((n) => n.type === 'n8n-nodes-base.postgres');
  assert.equal(flow.active, false);
  assert.ok(nodes.length > 0);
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
  return () => {
    const raw = cli('execute', '--id=' + id, '--rawOutput');
    const start = raw.search(/^\{/m);
    assert.ok(start >= 0);
    const execution = JSON.parse(raw.slice(start));
    assert.equal(execution.status, 'success');
    return execution.data.resultData;
  };
}
