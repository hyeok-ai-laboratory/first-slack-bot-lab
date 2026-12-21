import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { assemble } from '../126/assemble.mjs';
import { inspect as compare } from '../163/check.mjs';

// Only the fixed receiver's read-only preflight is loaded. No workflow, socket or billing API.
export async function audit({ readCost, readTeam, loadInspector, send, now = Date.now }) {
  let stage = 'cost';
  try {
    const cost = readCost();
    if (compare(cost, now()) !== 'within-input-bounds') return stage;
    stage = 'receiver';
    const inspect = await loadInspector();
    const valid = () => readCost() === cost && compare(cost, now()) === 'within-input-bounds';
    stage = 'cost';
    if (!valid()) return stage;
    stage = 'settings';
    const team = readTeam();
    let changed = false;
    const same = () => {
      if (changed) return false;
      try {
        if (valid() && readTeam() === team) return true;
      } catch {
        // A missing or unreadable input invalidates this entire check.
      }
      changed = true;
      return false;
    };
    stage = 'unavailable';
    const result = await inspect(team, (url, opts) => {
      if (!same()) throw Error('Inputs changed');
      return send(url, opts);
    });
    if (!same()) return 'changed';
    if (result.ok === true && result.stage === 'readable') return 'readable-only';
    return ['settings', 'workspace', 'channel', 'source', 'pages', 'comparison'].includes(
      result.stage,
    )
      ? result.stage
      : 'unavailable';
  } catch {
    return stage;
  }
}
export async function run({ readCost, readTeam, send = fetch, now }) {
  let pack;
  try {
    return await audit({
      readCost,
      readTeam,
      send,
      now,
      loadInspector: async () => {
        pack = assemble();
        return (await import(pathToFileURL(join(pack, 'team/preflight.mjs')))).inspect;
      },
    });
  } finally {
    if (pack) rmSync(pack, { recursive: true, force: true });
  }
}
if (import.meta.main) {
  let result = 'unavailable';
  try {
    if (process.argv.length === 2)
      result = await run({
        readCost: () => readFileSync(new URL('../../.local/credit.json', import.meta.url), 'utf8'),
        readTeam: () => readFileSync(new URL('../../.local/team.env', import.meta.url), 'utf8'),
      });
  } catch {
    // Never print errors with local paths, settings or credentials.
  }
  console.log(result);
  if (result !== 'readable-only') process.exitCode = 1;
}
