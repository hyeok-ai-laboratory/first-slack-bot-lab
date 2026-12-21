import { createHash } from 'node:crypto';
import { inspect } from '../163/check.mjs';

export const stamp = (value) => createHash('sha256').update(value).digest('hex');

// Prepare only from trusted local inputs before the planned start.
// The private pin is a change detector, never proof of credit or permission.
export function pin(readCost, readTeam, clock = Date.now) {
  const cost = readCost();
  if (inspect(cost, clock()) !== 'within-input-bounds') throw Error('Cost unavailable');
  const team = readTeam();
  if (
    !team ||
    cost !== readCost() ||
    team !== readTeam() ||
    inspect(cost, clock()) !== 'within-input-bounds'
  )
    throw Error('Inputs unavailable');
  return JSON.stringify([stamp(cost), stamp(team)]);
}

// Called in the launch process, then again in separate container processes.
// Inputs are read anew before each network request and command boundary.
export function bound({ readPin, readTeam, runtime }) {
  const pin = readPin();
  function check() {
    const plan = runtime();
    if (!plan || plan !== JSON.parse(pin)[0]) throw Error('Cost unavailable');
    const team = readTeam();
    if (
      !team ||
      pin !== JSON.stringify([plan, stamp(team)]) ||
      readPin() !== pin ||
      runtime() !== plan
    )
      throw Error('Inputs changed');
    return team;
  }
  return check;
}

export async function ready(inputs, inspectTeam, send) {
  try {
    const current = bound(inputs);
    const team = current();
    let changed = false;
    const result = await inspectTeam(team, (url, options) => {
      if (changed) throw Error('Blocked');
      try {
        current();
      } catch {
        changed = true;
        throw Error('Blocked');
      }
      return send(url, options);
    });
    return !changed && result?.ok === true && result.stage === 'readable' && current() === team;
  } catch {
    return false;
  }
}
