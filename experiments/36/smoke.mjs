import assert from 'node:assert/strict';
import flow from '../../workflows/safe-briefing.json' with { type: 'json' };
import { importFlow } from '../support/n8n.mjs';
import { allow, claim } from '../34/setup.mjs';
import { briefing, refresh } from './briefing.mjs';
import { sample } from './sample.mjs';

await briefing(async (lab) => {
  const { pool } = lab;
  await pool.query(allow);
  const {
    rows: [{ ticket }],
  } = await pool.query(claim);
  await pool.query('select lab34.finish($1,429,600)', [ticket]);
  const execute = await importFlow(lab, flow, 'BriefingLab36');
  const name = flow.nodes[1].name;
  function check(phase, coverage) {
    const result = execute();
    assert.equal(result.lastNodeExecuted, name);
    const rows = result.runData[name][0].data.main[0].map((item) => item.json);
    const linked = coverage === 'linked';
    assert.deepEqual(rows, [
      {
        model: 'waiting',
        coverage,
        task: coverage === 'unknown' ? null : '진행',
        issue: linked ? 'OPEN' : null,
        pr: linked ? 'MERGED' : null,
        project: linked ? '대기' : null,
      },
    ]);
    console.log(phase, coverage, 'waiting');
  }
  await refresh(pool, sample);
  check('429', 'linked');
  await refresh(pool, () => ({ ...sample(), github: null }));
  check('github_unavailable', 'task_only');
  const moved = sample();
  moved.task.parent.database_id = 'Other';
  await refresh(pool, () => moved);
  check('moved', 'unknown');
  await refresh(pool, sample);
  check('recovered', 'linked');
  await pool.query("update lab14.scenario set observed_at=observed_at+interval '5 minutes'");
  check('expired', 'unknown');
  assert.equal((await pool.query(claim)).rowCount, 0);
});
