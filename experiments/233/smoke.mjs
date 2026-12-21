import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
import { assemble, git } from '../126/assemble.mjs';
import { guard, roster } from './patch.mjs';

const pack = assemble();
try {
  const ref = 'f08bf34e216005ee7efe5e5c666c88ac7192e3b1';
  function add(name, contents) {
    const path = join(pack, 'experiments', name);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, contents, { flag: 'wx', mode: 0o600 });
  }
  for (const path of [
    '8/cluster.mjs',
    '40/startup.mjs',
    '64/local.mjs',
    '74/events.mjs',
    '134/receiver.mjs',
  ]) {
    add(path, git(process.cwd(), 'show', ref + ':experiments/' + path));
  }
  add('134/base.mjs', git(process.cwd(), 'show', ref + ':experiments/134/fixture.mjs'));
  add('134/patch.mjs', readFileSync(new URL('./patch.mjs', import.meta.url)));
  add(
    '134/fixture.mjs',
    `import {inject as base} from './base.mjs';
 import {roster} from './patch.mjs';
 export function inject(text){return roster(base(text));}`,
  );
  const file = join(pack, 'team', 'policy.mjs');
  const original = await import(pathToFileURL(file));
  writeFileSync(file, guard(readFileSync(file, 'utf8')));
  const updated = await import(pathToFileURL(file).href + '?guarded');
  const cfg = { team: 'TLAB', channel: 'CLAB', bot: 'UBOT', tester: 'UTEST' };
  const c = {
    id: cfg.channel,
    context_team_id: cfg.team,
    is_private: true,
    is_member: true,
    is_channel: true,
    is_archived: false,
    is_shared: false,
    is_ext_shared: false,
    is_org_shared: false,
    is_im: false,
    is_mpim: false,
    is_pending_ext_shared: false,
    pending_shared: [],
  };
  for (const response_metadata of [undefined, { next_cursor: false }]) {
    const m = { members: [cfg.bot, cfg.tester], response_metadata };
    assert.equal(original.allowed(c, m, cfg, cfg.tester), true);
    assert.equal(updated.allowed(c, m, cfg, cfg.tester), false);
  }
  console.log('incomplete roster accepted by policy 2 -> 0');
  const opts = { cwd: pack, stdio: 'inherit', env: { ...process.env, LAB_CHANNEL_ONLY: '1' } };
  execFileSync('npm', ['ci', '--ignore-scripts', '--offline', '--no-audit', '--no-fund'], opts);
  execFileSync(process.execPath, ['experiments/134/receiver.mjs'], opts);
} finally {
  rmSync(pack, { recursive: true, force: true });
}
