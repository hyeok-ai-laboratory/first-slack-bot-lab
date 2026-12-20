import { createServer } from 'node:http';
let count = 0;
const server = createServer((req, res) => {
  if (req.url !== '/quota' || req.method !== 'GET' || req.headers.authorization) {
    res.writeHead(400).end();
    return;
  }
  count++;
  process.send({ count });
  res.writeHead(count === 1 ? 429 : 200, {
    'Content-Type': 'application/json',
    'Retry-After': '60',
  });
  res.end('{}');
});
server.listen(0, '127.0.0.1', () => process.send({ port: server.address().port }));
process.on('disconnect', () => server.close());
