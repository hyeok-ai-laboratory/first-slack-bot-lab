import { receiver } from '../170/gate.mjs';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { inspect } from '../../team/preflight.mjs';
import { bound, ready, stamp } from './binding.mjs';

export async function requireBound(dir, checkTeam, expected) {
  const read = (name) => readFileSync(join(dir, name), 'utf8');
  try {
    const readPin = () => {
      const value = read('pin');
      if (!expected || stamp(value) !== expected) throw Error('Target changed');
      return value;
    };
    const inputs = {
      runtime: receiver(dir + '-state', Date.now, dir),
      readTeam: () => read('team.env'),
      readPin,
    };
    if (checkTeam) {
      if (await ready(inputs, inspect, fetch)) return;
    } else {
      bound(inputs)();
      return;
    }
  } catch {}
  console.error('Launch blocked');
  process.exit(1);
}

export function approvedStamp(dir) {
  try {
    return stamp(readFileSync(join(dir, 'pin'), 'utf8'));
  } catch {
    console.error('Launch blocked');
    process.exit(1);
  }
}
