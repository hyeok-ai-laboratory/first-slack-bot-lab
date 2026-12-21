import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { stamp } from '../181/binding.mjs';
import { access, transport } from '../216/access.mjs';
import { policy } from '../217/check.mjs';
import { install } from '../213/paired.mjs';
export const schema = () =>
  install() + policy + readFileSync(new URL('./monitor.sql', import.meta.url), 'utf8');

export async function restricted(lab) {
  const password = randomBytes(24).toString('hex');
  await lab.pool.query("alter role monitor219 password '" + password + "'");
  return { ...lab.config, user: 'monitor219', password, statement_timeout: 3000, max: 2 };
}
export async function issue(db, home, port, expected) {
  const check = access(home, port, expected);
  const raw = readFileSync(join(home, 'credit.json'), 'utf8');
  if (!check(port) || stamp(raw) !== JSON.parse(expected)[0]) return false;
  const {
    rows: [r],
  } = await db.query('select lab217.arm($1,$2) as ok', [stamp(expected), JSON.parse(raw).stop]);
  if (r.ok && !check(port)) {
    await db.query('select lab217.retire($1)', [stamp(expected)]);
    return false;
  }
  return r.ok;
}
export function supervisor(db, home, port, expected, send = fetch) {
  const id = stamp(expected);
  let allowed;
  try {
    allowed = access(home, port, expected);
  } catch {
    allowed = () => false;
  }
  const post = transport(port, allowed, send);
  let stopped = false,
    retired = false;
  async function current() {
    if (retired) return false;
    try {
      if (!stopped && allowed(port)) {
        const {
          rows: [r],
        } = await db.query('select lab217.active($1) as ok', [id]);
        if (!stopped && r.ok && allowed(port)) return true;
      }
    } catch {}
    stopped = true;
    try {
      await db.query('select lab217.retire($1)', [id]);
      retired = true;
    } catch {
      // Retry only the conditional retirement on the next tick.
    }
    return false;
  }
  return {
    current,
    cancel() {
      stopped = true;
      return current();
    },
    async request(body) {
      if (!(await current())) return null;
      const result = await post(body);
      return (await current()) ? result : null;
    },
  };
}
