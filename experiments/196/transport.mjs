// Preloaded only in the disposable pack. No network service is contacted.
import { appendFileSync } from 'node:fs';
import { Socket } from 'node:net';
import { sample, ids } from '../130/fixture.mjs';
const log = (entry) => appendFileSync(process.env.LAB_TRACE, entry + '\n');
const connect = Socket.prototype.connect;
Socket.prototype.connect = function (...args) {
  const opts = Array.isArray(args[0]) ? args[0][0] : args[0];
  const host = typeof opts === 'object' ? opts?.host : args[1];
  if (!['127.0.0.1', '::1', 'localhost'].includes(host)) throw Error('Non-local socket blocked');
  return connect.apply(this, args);
};
const rows = sample();
const responses = new Map([
  ['/api/auth.test', rows[0]],
  ['/api/conversations.info', rows[1]],
  ['/api/conversations.members', rows[2]],
  ['/v1/data_sources/' + ids.source, rows[3]],
  ['/v1/pages/' + ids.note, rows[4]],
  ['/v1/pages/' + ids.task, rows[5]],
  ['/api/apps.connections.open', { ok: true, url: 'wss://socket.invalid/' }],
]);
globalThis.fetch = async (url, opts) => {
  const { hostname, pathname } = new URL(url);
  if (!['slack.com', 'api.notion.com'].includes(hostname)) throw Error('Blocked transport');
  if (
    pathname === '/api/chat.postMessage' ||
    opts.method === 'PATCH' ||
    (opts.method === 'POST' && pathname === '/v1/pages')
  ) {
    log('write');
    throw Error('No changes allowed');
  }
  const data = responses.get(pathname);
  if (!data) throw Error('Unrecognized request');
  log('read');
  return Response.json(data);
};
globalThis.WebSocket = class {
  constructor(url) {
    if (url !== 'wss://socket.invalid/') throw Error('Unexpected endpoint');
    log('open');
  }
  close() {
    log('close');
  }
};
