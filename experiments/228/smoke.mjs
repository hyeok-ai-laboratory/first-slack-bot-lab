import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
import { permitted } from './contract.mjs';
import { cases } from './cases.mjs';

const sources = [
  ['69', '745937182fecc45d25d869506c5a520644d11aa3'],
  ['147', '6576ae44e5449f57af8b2717936ca438187e65df'],
];
const choice = process.argv.slice(2);
assert(
  choice.length <= 1 && (!choice.length || sources.some(([, sha]) => sha === choice[0])),
  'unknown candidate',
);
for (const [name, sha] of sources) {
  if (choice.length && sha !== choice[0]) continue;
  const dir = mkdtempSync(join(tmpdir(), 'audience-'));
  try {
    for (const file of ['policy.mjs', 'calendar.mjs', 'task-command.mjs', 'target.mjs']) {
      const bytes = execFileSync('git', [
        '--no-replace-objects',
        'cat-file',
        'blob',
        sha + ':team/' + file,
      ]);
      writeFileSync(join(dir, file), bytes, { flag: 'wx' });
    }
    const policy = await import(pathToFileURL(join(dir, 'policy.mjs')));
    const { readSettings, fixtureTarget } = await import(pathToFileURL(join(dir, 'target.mjs')));
    const input = {
      ...fixtureTarget,
      SLACK_TEAM: 'TLAB',
      SLACK_CHANNEL: 'CLAB',
      SLACK_APP_TOKEN: 'fixture',
      SLACK_BOT_TOKEN: 'fixture',
      NOTION_TOKEN: 'fixture',
    };
    const lines = Object.entries(input)
      .map(([k, v]) => k + '=' + v)
      .join('\n');
    assert.equal(readSettings(lines + '\nSLACK_TESTER=UTEST').SLACK_TESTER, 'UTEST');
    if (name === '69') assert.equal(readSettings(lines).SLACK_TESTER, undefined);
    else assert.throws(() => readSettings(lines));
    const violations = [];
    let successes = 0;
    let unwanted = 0;
    for (const { cfg, body, info, list, label, intent, expected } of cases()) {
      const parsed = policy.parse(body, cfg);
      const native =
        parsed?.intent === intent && policy.allowed(info.channel, list, cfg, parsed.actor);
      if (native && !expected) violations.push(label);
      const checked = permitted(cfg, body, info, list) && native;
      assert.equal(checked, expected, name + ' ' + label + ' ' + intent);
      if (checked && expected) successes++;
      if (checked && !expected) unwanted++;
    }
    console.log(
      'candidate',
      name,
      'unwanted',
      violations.length,
      'guarded',
      unwanted,
      'valid',
      successes,
    );
    console.log([...new Set(violations)].join(', '));
    assert.equal(successes, 4);
    const accepted = ['missingTester', 'missingCursor', 'malformedCursor', 'malformedPending'];
    if (name === '69') accepted.unshift('extra', 'outsider', 'duplicate');
    assert.deepEqual(violations, [...accepted, ...accepted]);
    if (choice.length && violations.length) process.exitCode = 1;
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
}
