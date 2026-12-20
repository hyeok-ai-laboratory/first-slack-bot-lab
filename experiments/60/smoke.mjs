import assert from 'node:assert/strict';
import { importFlow } from '../support/n8n.mjs';
import { observe, socket, tick } from './setup.mjs';
import flow from '../../workflows/service-observation.json' with { type: 'json' };

await observe(async (lab) => {
  const execute = await importFlow(lab, flow, 'ServiceObservation60');
  const name = flow.nodes[1].name;
  function check(db, state, count) {
    const result = execute();
    assert.equal(result.lastNodeExecuted, name);
    const row = result.runData[name][0].data.main[0][0].json;
    assert.deepEqual([row.db_state, row.service_state, row.clean_samples], [db, state, count]);
    console.log(db, state, count);
  }
  const { pool } = lab;
  await socket(pool, true);
  await pool.query(tick);
  check('collecting', 'collecting', 1);
  await socket(pool, false);
  check('collecting', 'offline', 1);
  await socket(pool, true, 2);
  await pool.query('insert into inbox(sending) values(now())');
  check('collecting', 'unconfirmed', 1);
  const restarted = await lab.restart();
  check('restarted', 'restarted', 1);
  await restarted.query('update inbox set sent=now(),sending=null');
  await socket(restarted, true, 3);
  await restarted.query(tick);
  check('collecting', 'collecting', 1);
});
