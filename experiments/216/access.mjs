import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { guard } from '../186/guard.mjs';
import { pinned } from '../27/boundary.mjs';
import { endpoint } from '../207/transport.mjs';

export function target(port) {
  const { database, source } = pinned();
  return JSON.stringify({ database, source, url: endpoint(port) });
}

// A single worker owns the cost journal. Only the supervisor supplies the
// original pin and local upstream. The cursor never selects the destination.
export function access(home, port, expected, clock = Date.now) {
  const read = (name) => readFileSync(join(home, name), 'utf8');
  const team = target(port);
  const runtime = guard(
    home,
    () => {
      if (read('team.env') !== team) throw Error('target mismatch');
      return team;
    },
    () => {
      const value = read('pin');
      if (!expected || value !== expected) throw Error('target not pinned');
      return value;
    },
    clock,
  );
  const epoch = JSON.parse(expected)[0];
  if (typeof epoch !== 'string' || !/^[0-9a-f]{64}$/.test(epoch)) throw Error('bad plan');
  let stopped = false;
  function allowed(destination) {
    if (stopped || destination !== port) return false;
    try {
      if (runtime.check(undefined, epoch) === epoch) return true;
    } catch {}
    stopped = true;
    return false;
  }
  return allowed;
}

export function transport(port, allowed, send = fetch) {
  const url = endpoint(port);
  let busy = false;
  return async (body) => {
    if (busy) return null;
    busy = true;
    try {
      const { page_size, start_cursor } = body;
      if (
        page_size !== 20 ||
        (Object.hasOwn(body, 'start_cursor') &&
          (typeof start_cursor !== 'string' || !start_cursor.trim() || start_cursor.length > 128))
      )
        return null;
      const data = JSON.stringify({ page_size, start_cursor });
      if (!allowed(port)) return null;
      try {
        const response = await send(url, {
          method: 'POST',
          body: data,
          redirect: 'error',
          signal: AbortSignal.timeout(3000),
          headers: { 'Content-Type': 'application/json' },
        });
        const raw = await response.text();
        if (!allowed(port) || response.status !== 200) return null;
        return raw;
      } catch {
        // A lost response must not skip the check for a simultaneous stop.
        allowed(port);
        return null;
      }
    } finally {
      busy = false;
    }
  };
}
