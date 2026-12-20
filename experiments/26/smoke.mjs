import assert from 'node:assert/strict';
import { cluster } from '../8/cluster.mjs';
import { importFlow } from '../support/n8n.mjs';
import flow from '../../workflows/observation.json' with { type: 'json' };

await cluster(
  async (lab) => {
    const execute = await importFlow(lab, flow, 'ObservationLab26');
    const name = flow.nodes.find((n) => n.id === 'read').name;
    function check(state, samples) {
      const result = execute();
      assert.equal(result.lastNodeExecuted, name);
      const row = result.runData[name][0].data.main[0][0].json;
      assert.equal(row.state, state);
      assert.equal(row.samples, samples);
      console.log(row);
    }
    check('empty', 0);
    const tick = flow.nodes.find((n) => n.id === 'tick').parameters.query;
    await lab.pool.query('set role workflow');
    assert.equal((await lab.pool.query(tick)).rows[0].recorded, true);
    check('collecting', 1);
    const pool = await lab.restart();
    check('restarted', 1);
    await pool.query('set role workflow');
    await pool.query(tick);
    check('collecting', 1);
  },
  new URL('./observe.sql', import.meta.url),
);
