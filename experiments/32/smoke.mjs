import assert from 'node:assert/strict';
import flow from '../../workflows/controlled-approval.json' with { type: 'json' };
import { importFlow } from '../support/n8n.mjs';
import { controlled } from './setup.mjs';
import { session } from './ssh.mjs';

await controlled(async (lab) => {
  const command = await session(lab);
  assert.equal(command('status'), 'paused 1');
  assert.equal(command('resume 1; status', 2), '');
  assert.equal(command('resume 1'), 'enabled 2');
  assert.equal(command('pause 2'), 'paused 3');
  assert.equal(command('resume 1', 3), 'conflict');
  console.log('SSH paused 1 → enabled 2 → paused 3, stale resume rejected');
  const execute = await importFlow(lab, flow, 'ControlledLab32');
  function check(expected, revision) {
    const result = execute();
    const [decision, receipt] = flow.nodes
      .slice(1, 3)
      .map((n) => result.runData[n.name][0].data.main[0][0].json);
    assert.equal(decision.outcome, expected);
    assert.equal(receipt.revision, revision);
    assert.equal(receipt.verified, revision === 2);
    console.log(expected, receipt.state, revision);
  }
  check('paused', 1);
  const pool = await lab.restart();
  assert.equal(command('status'), 'paused 3');
  check('paused', 1);
  assert.equal(command('resume 3'), 'enabled 4');
  assert.equal(
    (await pool.query("select revision from lab8.task where id='A'")).rows[0].revision,
    1,
  );
  check('applied', 2);
  check('already_applied', 2);
});
