import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export function installWindow(pack) {
  function patch(file, from, to) {
    const name = join(pack, 'team', file + '.mjs');
    const source = readFileSync(name, 'utf8');
    assert.equal(source.split(from).length, 2, 'unexpected candidate entry');
    writeFileSync(
      name,
      source.replace(from, () => to),
    );
  }
  patch(
    'api',
    "export const check=mock?()=>{}:inputs('/run/launch',env.LAUNCH_EXPECTED).check;",
    `const binding=mock?null:inputs('/run/launch',env.LAUNCH_EXPECTED);
export const check=mock?()=>{}:binding.check;
export const accepts=mock?()=>true:binding.accepts;`,
  );
  patch('socket', 'channelOnly, check', 'channelOnly, check, accepts');
  patch(
    'socket',
    'if (e)\n            await pool.query(',
    'if (e && accepts(e.ts))\n            await pool.query(',
  );
  patch(
    'approval',
    'async function pendingEvent(id, run) {',
    `import {accepts} from './api.mjs';
import {eventTime} from '../experiments/170/gate.mjs';
async function pendingEvent(id, run) {`,
  );
  patch(
    'approval',
    '    const check = member(e.actor);',
    `    if (!accepts(eventTime(e))) return await suppress(db,e);
    const check = member(e.actor);`,
  );
}
