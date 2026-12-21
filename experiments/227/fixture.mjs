import assert from 'node:assert/strict';
import { plan } from '../170/check.mjs';
import { stamp } from '../181/binding.mjs';
import { arm } from '../217/check.mjs';
import { pulse } from '../221/expiry.mjs';
import { install, guard, confirm } from '../223/quota.mjs';
export async function setup(db) {
  await db.query(install() + guard);
  const raw = JSON.stringify({ ...plan(Date.now()), llm: 'free-only' });
  async function bind(name) {
    const pin = JSON.stringify([stamp(raw), stamp(name)]);
    const id = stamp(pin);
    assert(await arm(db, id));
    assert(await pulse(db, id));
    return { id, renew: () => confirm(db, raw, pin) };
  }
  const first = await bind('A');
  assert(await first.renew());
  return { bind, first };
}
