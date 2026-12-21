import { parentPort, workerData } from 'node:worker_threads';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { appendFileSync } from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';
import { list } from '../207/fixture.mjs';
import { endpoint } from '../207/transport.mjs';
import { change } from '../216/fixture.mjs';
import { supervisor } from './control.mjs';

const db = new pg.Pool(workerData.connection);
const log = join(workerData.home, 'requests');
let active,
  count,
  settings,
  checking = false;
db.on('error', () => {
  void active?.cancel();
});
async function serve(fn) {
  const server = createServer(async (req, res) => {
    try {
      if (
        req.method !== 'POST' ||
        req.url !== new URL(endpoint(server.address().port)).pathname ||
        req.headers.authorization
      )
        throw Error();
      let raw = '';
      for await (const chunk of req) raw += chunk;
      const output = await fn(JSON.parse(raw));
      res.writeHead(output === null ? 403 : 200, { 'Content-Type': 'application/json' });
      res.end(output ?? '{}');
    } catch {
      res.writeHead(400);
      res.end('{}');
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return server.address().port;
}
const upstream = await serve((body) => {
  const ix = count++ % 6;
  const ok = body.page_size === 20 && body.start_cursor === (ix ? 'p' + ix : undefined);
  appendFileSync(log, ok ? 'query\n' : 'unexpected\n');
  if (!ok) throw Error();
  if (settings.at === count) change(settings.home, settings.kind);
  return JSON.stringify(list(ix * 20, settings.withdrawn));
});
const gateway = await serve((body) => active.request(body));
parentPort.on('message', (data) => {
  settings = data;
  count = 0;
  active = supervisor(db, data.home, upstream, data.expected);
  parentPort.postMessage('ready');
});
setInterval(async () => {
  if (!active || checking) return;
  checking = true;
  try {
    await active.current();
  } finally {
    checking = false;
  }
}, 250);
parentPort.postMessage({ upstream, gateway });
