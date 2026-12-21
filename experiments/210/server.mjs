import { parentPort, workerData } from 'node:worker_threads';
import { createServer } from 'node:http';
import { readFileSync, appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { list } from '../207/fixture.mjs';
import { endpoint } from '../207/transport.mjs';

const log = join(workerData, 'requests');
const server = createServer(async (req, res) => {
  let raw = '';
  for await (const chunk of req) raw += chunk;
  const i = readFileSync(log, 'utf8').split('\n').length;
  const mode = readFileSync(join(workerData, 'mode'), 'utf8');
  const expected = (i - 1) % 6;
  const data = JSON.parse(raw || '{}');
  const ok =
    req.method === 'POST' &&
    !req.headers.authorization &&
    req.url === new URL(endpoint(server.address().port)).pathname &&
    data.page_size === 20 &&
    (expected ? data.start_cursor === 'p' + expected : !Object.hasOwn(data, 'start_cursor'));
  appendFileSync(log, ok ? 'query\n' : 'unexpected\n');
  if (!ok) {
    res.writeHead(400);
    res.end();
    return;
  }
  if (mode === 'lost' && i === 2) {
    res.destroy();
    return;
  }
  if (mode === 'limited' && i === 2) res.statusCode = 429;
  const body = list(expected * 20, mode !== 'old' && (mode !== 'changed' || i > 6));
  if (mode === 'moved' && i === 1) body.results[19].parent.database_id = 'other';
  if (mode === 'repeat' && i === 3) body.next_cursor = 'p1';
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(body));
});
server.listen(0, '127.0.0.1', () => parentPort.postMessage(server.address().port));
