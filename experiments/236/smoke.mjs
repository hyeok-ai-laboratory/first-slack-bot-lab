import { EventEmitter } from 'node:events';
import { setImmediate as tick } from 'node:timers/promises';
import assert from 'node:assert/strict';
import { track } from './drain.mjs';

export async function trial(guard) {
  const pool = new EventEmitter();
  const clients = Array.from({ length: 3 }, () => new EventEmitter());
  let closed = 0,
    remaining;
  pool.end = async () => {};
  const close = guard ? track(pool) : () => pool.end();
  for (const client of clients) {
    client.once('end', () => closed++);
    pool.emit('connect', client);
  }
  clients[0].emit('end');
  const done = close().then(() => {
    remaining = clients.length - closed;
  });
  await tick();
  assert.equal(remaining, guard ? undefined : 2);
  clients[2].emit('end');
  await tick();
  assert.equal(remaining, guard ? undefined : 2);
  clients[1].emit('end');
  await done;
  assert.equal(remaining, guard ? 0 : 2);
  console.log(guard ? 'tracked' : 'original', 'clients still open at teardown', remaining);
}
if (import.meta.main) {
  await trial(false);
  await trial(true);
}
