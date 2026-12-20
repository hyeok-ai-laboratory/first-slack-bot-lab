import { createServer } from 'node:http';
import pg from 'pg';
import { fixtures } from '../10/mention.mjs';
import { deliver } from './delivery.mjs';

process.once('message', (config) => {
  const pool = new pg.Pool(config);
  const { channel } = fixtures();
  let count = 0;
  const server = createServer(async (req, res) => {
    if (req.url !== '/deliver' || req.method !== 'POST' || req.headers.authorization)
      return res.writeHead(400).end();
    try {
      let body = '';
      for await (const chunk of req) {
        body += chunk;
        if (body.length > 128) throw Error('bad request');
      }
      const data = JSON.parse(body);
      if (!Number.isSafeInteger(data.id) || Object.keys(data).length !== 1)
        throw Error('bad ticket');
      const status = await deliver(pool, data.id, channel, async (payload) => {
        if (payload.channel !== channel.id) throw Error('unknown destination');
        count++;
        return { ok: true, channel: channel.id, ts: String(1700000000 + count) + '.000001' };
      });
      res
        .writeHead(200, { 'Content-Type': 'application/json' })
        .end(JSON.stringify({ status, count }));
    } catch {
      res.writeHead(500).end();
    }
  });
  server.listen(0, '127.0.0.1', () => process.send(server.address().port));
  process.on('disconnect', () => server.close(() => pool.end()));
});
