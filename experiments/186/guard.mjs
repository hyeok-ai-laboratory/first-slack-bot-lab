import { writeFileSync, lstatSync } from 'node:fs';
import { join } from 'node:path';
import { bound } from '../181/binding.mjs';
import { receiver } from '../170/gate.mjs';

// Single receiver. A worker records a mismatch even if the file is restored
// before the independent observer wakes up. Only a confirmed stop retires it.
export function guard(home, readTeam, readPin, clock = Date.now) {
  const file = join(home, 'target-stop');
  const runtime = receiver(home, clock);
  const expected = readPin();
  let failed = false;
  function current(plan) {
    try {
      if (failed || !plan || expected !== readPin()) return false;
      try {
        lstatSync(file);
        return false;
      } catch (err) {
        if (err.code !== 'ENOENT') return false;
      }
      bound({ readTeam, readPin, runtime: () => plan })();
      return expected === readPin();
    } catch {
      return false;
    }
  }
  function check(ts, epoch) {
    const plan = runtime(ts, epoch);
    if (!plan) return null;
    if (current(plan)) return plan;
    failed = true;
    try {
      writeFileSync(file, 'paused', { flag: 'wx', mode: 0o600, flush: true });
    } catch {}
    return null;
  }
  return { current, check };
}
