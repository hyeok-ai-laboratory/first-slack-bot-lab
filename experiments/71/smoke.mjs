import assert from 'node:assert/strict';
import { importFlow } from '../support/n8n.mjs';
import { observe, socket, tick } from '../60/setup.mjs';
import flow from '../../workflows/service-observation.json' with { type: 'json' };

await observe(async (lab) => {
  const execute = await importFlow(lab, flow, 'QueueObservation71');
  const { pool } = lab;
  const check = async (expected) => {
    await socket(pool, true);
    const result = execute();
    const name = flow.nodes[1].name;
    assert.equal(result.lastNodeExecuted, name);
    const r = result.runData[name][0].data.main[0][0].json;
    const actual = [r.service_state, r.pending_posts, r.clean_samples];
    assert.deepEqual(actual, expected);
    console.log(...actual);
  };
  await pool.query(`insert into inbox(attempts,next_try) values
    (5,now()-interval '2 seconds'),(0,now()-interval '2 minutes'),
    (3,now()+interval '90 seconds')`);
  const prior = await pool.query(
    'select 1 from inbox where sent is null and (sending is not null or legacy_hold)',
  );
  assert.equal(prior.rowCount, 0);
  console.log('prior pending', prior.rowCount);
  await socket(pool, true);
  await pool.query(tick);
  await check(['unconfirmed', 2, 0]);
  await pool.query(`update inbox set suppressed_at=now() where attempts=5;
    update inbox set sent=now() where attempts=0`);
  await check(['unconfirmed', 0, 0]);
  await pool.query(
    "select pg_sleep(greatest(0,extract(epoch from max(observed)+interval '20 seconds'-clock_timestamp()))) from lab26.pulse",
  );
  await socket(pool, true);
  assert((await pool.query(tick)).rows[0].recorded);
  await check(['collecting', 0, 1]);
});
