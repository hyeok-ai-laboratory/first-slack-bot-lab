import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { assemble, git, receiver } from '../126/assemble.mjs';
import { sample as budget, clock } from '../163/sample.mjs';
import { run } from './check.mjs';
const pack = assemble();
try {
  for (const file of ['experiments/130/fixture.mjs', 'experiments/10/mention.mjs']) {
    const path = join(pack, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, git(process.cwd(), 'show', receiver + ':' + file), { flag: 'wx' });
  }
  const { sample, raw, config, ids, channel } = await import(
    pathToFileURL(join(pack, 'experiments/130/fixture.mjs'))
  );
  const routes = [
    'https://slack.com/api/auth.test',
    'https://slack.com/api/conversations.info?channel=' + channel.id,
    'https://slack.com/api/conversations.members?channel=' + channel.id + '&limit=100',
    'https://api.notion.com/v1/data_sources/' + ids.source,
    ...[ids.note, ids.task].map((id) => 'https://api.notion.com/v1/pages/' + id),
  ];
  for (const [mode, expected, limit] of [
    ['missing', 'cost', 0],
    ['over', 'cost', 0],
    ['audience', 'channel', 3],
    ['change', 'changed', 2],
    ['expire', 'changed', 4],
    ['late', 'changed', 6],
    ['ok', 'readable-only', 6],
  ]) {
    const rows = sample();
    const cost = budget();
    let team = raw(config),
      time = clock,
      reads = 0;
    const calls = [];
    if (mode === 'over') cost.monthly['2030-12'].existingKrw++;
    if (mode === 'audience') rows[2].members.push('UOTHER');
    const result = await run({
      now: () => time,
      readCost: () => (mode === 'missing' ? '' : JSON.stringify(cost)),
      readTeam: () => {
        reads++;
        return team;
      },
      send: async (url, opts) => {
        const i = calls.length;
        calls.push([url, opts.method, opts.redirect, opts.body]);
        if (mode === 'change' && i === 1) team += '\n';
        if (mode === 'expire' && i === 3) time = Date.parse(cost.start) + 1;
        if (mode === 'late' && i === 5) cost.balanceKrw++;
        return Response.json(rows[i]);
      },
    });
    assert.equal(result, expected);
    if (!limit) assert.equal(reads, 0);
    assert.deepEqual(
      calls,
      routes.slice(0, limit).map((u, i) => [u, i ? 'GET' : 'POST', 'error', undefined]),
    );
    console.log(mode, result, calls.length);
  }
} finally {
  rmSync(pack, { recursive: true, force: true });
}
