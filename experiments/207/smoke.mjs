import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { list } from './fixture.mjs';
import { http, decoder, endpoint } from './transport.mjs';

const labels = [
  'normal',
  'moved',
  'database',
  'archived',
  'limited',
  'redirect',
  'corrupt',
  'missing',
  'unmapped',
  'lost',
];
const requests = [];
const server = createServer(async (req, res) => {
  let raw = '';
  for await (const chunk of req) raw += chunk;
  const cursor = JSON.parse(raw).start_cursor;
  requests.push({
    method: req.method,
    path: req.url,
    cursor,
    raw,
    auth: !!req.headers.authorization,
  });
  const body = list(0, true);
  const last = body.results.at(-1);
  if (cursor === 'moved') last.parent.data_source_id = 'different';
  if (cursor === 'database') last.parent.database_id = 'different';
  if (cursor === 'archived') last.archived = true;
  if (cursor === 'missing') delete last.parent;
  if (cursor === 'unmapped') last.id = 'unmapped';
  if (cursor === 'limited') res.statusCode = 429;
  if (cursor === 'redirect') {
    res.statusCode = 307;
    res.setHeader('Location', '/must-not-follow');
  }
  if (cursor === 'lost') {
    res.destroy();
    return;
  }
  res.setHeader('Content-Type', 'application/json');
  res.end(cursor === 'corrupt' ? '{' : JSON.stringify(body));
});
const home = mkdtempSync(join(tmpdir(), 'page-http-'));
try {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = server.address().port;
  const id = 'PageHttpLab207';
  const trigger = {
    id: 'trigger',
    name: '가상 입력',
    type: 'n8n-nodes-base.manualTrigger',
    typeVersion: 1,
    position: [0, 0],
    parameters: {},
  };
  const code = (name, jsCode, x) => ({
    id: name,
    name,
    type: 'n8n-nodes-base.code',
    typeVersion: 2,
    position: [x, 0],
    parameters: { mode: 'runOnceForAllItems', jsCode },
  });
  const nodes = [
    trigger,
    code('cases', 'return ' + JSON.stringify(labels) + '.map(cursor=>({json:{cursor}}));', 280),
    http(port),
    code('decode', decoder() + '\nreturn $input.all().map(i=>({json:read(i.json)}));', 1100),
  ];
  const connections = {};
  for (let i = 1; i < nodes.length; i++)
    connections[nodes[i - 1].name] = { main: [[{ node: nodes[i].name, type: 'main', index: 0 }]] };
  const flow = {
    name: '격리 HTTP 조회 검증',
    active: false,
    id,
    settings: { executionOrder: 'v1' },
    nodes,
    connections,
  };
  writeFileSync(join(home, 'flow.json'), JSON.stringify(flow));
  const cli = async (...args) =>
    (
      await promisify(execFile)('n8n', args, {
        cwd: home,
        timeout: 90000,
        maxBuffer: 4 * 1024 * 1024,
        env: {
          HOME: home,
          PATH: process.env.PATH,
          N8N_USER_FOLDER: home,
          N8N_DIAGNOSTICS_ENABLED: 'false',
          N8N_VERSION_NOTIFICATIONS_ENABLED: 'false',
          N8N_TEMPLATES_ENABLED: 'false',
          N8N_LISTEN_ADDRESS: '127.0.0.1',
        },
      })
    ).stdout;
  await cli('import:workflow', '--input=flow.json');
  const out = await cli('execute', '--id=' + id, '--rawOutput');
  const execution = JSON.parse(out.slice(out.search(/^\{/m)));
  assert.equal(execution.status, 'success');
  const rows = execution.data.resultData.runData.decode[0].data.main[0];
  console.log('requests', requests.length, 'responses', rows.length);
  assert.deepEqual(requests.map((r) => r.cursor).sort(), [...labels].sort());
  for (const r of requests) {
    assert.equal(r.method, 'POST');
    assert.equal(r.path, new URL(endpoint(port)).pathname);
    assert.deepEqual(JSON.parse(r.raw), { page_size: 20, start_cursor: r.cursor });
    assert.equal(r.auth, false);
  }
  assert.equal(rows.length, labels.length);
  for (const [i, { json: r }] of rows.entries()) {
    const label = labels[i];
    const kept = ['moved', 'database', 'archived', 'missing', 'unmapped'].includes(label)
      ? 19
      : label === 'normal'
        ? 20
        : 0;
    console.log(label, r.results.length, r.has_more === true ? 'next' : 'stop');
    assert.equal(r.results.length, kept);
    assert.equal(r.has_more, i === 0 ? true : null);
    assert.equal(r.next_cursor, i === 0 ? 'p1' : null);
    if (kept)
      assert.deepEqual(r.results[0], {
        id: 'D001',
        revision: 2,
        confirmed: false,
        decision: 'A → 진행',
      });
  }
} finally {
  server.closeAllConnections();
  server.close();
  rmSync(home, { recursive: true, force: true });
}
