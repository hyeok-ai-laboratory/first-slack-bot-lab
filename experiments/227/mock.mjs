import { parentPort, workerData } from 'node:worker_threads';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { appendFileSync } from 'node:fs';
import pg from 'pg';
import { pulse } from '../221/expiry.mjs';

const db = new pg.Pool(workerData.connection);
let id,
  mode,
  busy = false;
parentPort.on('message', (data) => {
  id = data.id;
  mode = data.mode;
  parentPort.postMessage('ready');
});
setInterval(async () => {
  if (!id || busy) return;
  busy = true;
  try {
    await pulse(db, id);
  } finally {
    busy = false;
  }
}, 250);
const server = createServer((req, res) => {
  if (req.url !== '/quota' || req.method !== 'GET' || req.headers.authorization) {
    appendFileSync(workerData.log, 'invalid\n');
    res.writeHead(400).end();
    return;
  }
  appendFileSync(workerData.log, 'accepted\n');
  if (mode === 'lost') {
    res.destroy();
    return;
  }
  res.writeHead(mode === 'limited' ? 429 : 200, {
    'Content-Type': 'application/json',
    'Retry-After': '60',
  });
  res.end('{}');
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
parentPort.postMessage(server.address().port);
