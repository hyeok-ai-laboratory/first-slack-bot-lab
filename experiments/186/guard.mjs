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
  function clear() {
    for (const path of [file, join(home, 'idle-stop')]) {
      try {
        lstatSync(path);
        return false;
      } catch (err) {
        if (err.code !== 'ENOENT') return false;
      }
    }
    return true;
  }
  function current(plan) {
    try {
      if (failed || !plan || !clear()) return false;
      const readExpected = () => {
        if (expected !== readPin()) throw Error('Target changed');
        return expected;
      };
      const team = bound({ readTeam, readPin: readExpected, runtime: () => plan })();
      return team === readTeam() && clear();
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
