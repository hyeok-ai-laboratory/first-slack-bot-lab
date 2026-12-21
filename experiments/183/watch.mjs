import { readFileSync, writeFileSync, renameSync, unlinkSync, lstatSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { evaluate, receiver } from '../170/gate.mjs';

// Observe the worker journal without writing it. Only take over after exit.
export function watch(
  home,
  expected,
  { stop, pause, creditDir = home, current = () => true },
  clock = Date.now,
) {
  const path = join(home, 'runtime-state.json');
  const read = () => JSON.parse(readFileSync(path, 'utf8'));
  const healthy = () => {
    try {
      const state = read();
      if (!expected || expected !== state.plan) return false;
      return (
        evaluate(readFileSync(join(creditDir, 'credit.json'), 'utf8'), state, clock()).plan ===
          expected && current(expected) === true
      );
    } catch {
      return false;
    }
  };
  let ending;
  async function finish() {
    const marker = join(home, 'idle-stop');
    let held = false;
    try {
      writeFileSync(marker, 'pending', { flag: 'wx', mode: 0o600, flush: true });
      held = true;
    } catch {}
    const [stopped, pausedDB] = await Promise.allSettled([
      Promise.resolve().then(stop),
      Promise.resolve().then(pause),
    ]);
    if (!held || stopped.status !== 'fulfilled' || stopped.value !== true)
      throw Error('Shutdown unconfirmed');
    // Even if the input has been restored while shutting down, record the gap.
    const paused = evaluate('', read(), clock());
    writeFileSync(path + '.pause', JSON.stringify(paused), {
      flag: 'wx',
      mode: 0o600,
      flush: true,
    });
    renameSync(path + '.pause', path);
    if (pausedDB.status !== 'fulfilled' || pausedDB.value !== true)
      throw Error('Approval pause unconfirmed');
    unlinkSync(marker);
    return stopped.value;
  }
  function poll() {
    if (!ending && !healthy()) ending = finish();
    return ending;
  }
  return {
    poll,
    async wait() {
      for (;;) {
        const stopped = poll();
        if (stopped) return stopped;
        await delay(125);
      }
    },
  };
}

export function startIfCurrent(home, start, clock = Date.now, creditDir = home) {
  try {
    lstatSync(join(home, 'idle-stop'));
    return null;
  } catch (error) {
    if (error.code !== 'ENOENT') return null;
  }
  const active = receiver(home, clock, creditDir)();
  if (!active) return null;
  return start();
}
