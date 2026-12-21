import { lstatSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { bound, stamp } from '../181/binding.mjs';
import { receiver } from '../170/gate.mjs';

export function clear(state) {
  for (const file of ['idle-stop', 'target-stop']) {
    try {
      lstatSync(join(state, file));
      return false;
    } catch (error) {
      if (error.code !== 'ENOENT') return false;
    }
  }
  return true;
}

// Parent polls without updating the journal. The running child is its only writer.
export function inputs(dir, expected, clock = Date.now) {
  const state = dir + '-state';
  const read = (file) => readFileSync(join(dir, file), 'utf8');
  const runtime = receiver(state, clock, dir);
  const readPin = () => {
    const pin = read('pin');
    if (!expected || stamp(pin) !== expected) throw Error('Unapproved inputs');
    return pin;
  };
  const readTeam = () => read('team.env');
  let blocked = false;
  function current(plan) {
    if (blocked || !clear(state)) return false;
    bound({ readTeam, readPin, runtime: () => plan })();
    return clear(state);
  }
  function check() {
    if (blocked || !clear(state)) throw Error('Receiver stopped');
    try {
      const team = bound({ readPin, readTeam, runtime })();
      if (clear(state)) return team;
    } catch {}
    blocked = true;
    try {
      writeFileSync(join(state, 'target-stop'), 'paused', { flag: 'wx', mode: 0o600, flush: true });
    } catch {}
    throw Error('Receiver stopped');
  }
  function accepts(ts) {
    check();
    if (typeof ts !== 'string') return false;
    const [plan] = JSON.parse(readPin());
    return runtime(ts, plan) === plan;
  }
  return { current, check, accepts };
}
