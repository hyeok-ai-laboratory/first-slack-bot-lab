import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { importFlow } from '../support/n8n.mjs';
import flow from '../../workflows/retire-citations.json' with { type: 'json' };

export async function verifyRetirement(lab, count = 3) {
  const { pool } = lab;
  await pool.query(readFileSync(new URL('./retire.sql', import.meta.url), 'utf8'));
  const aged = await pool.query(`update inbox set attempts=5,next_try=now()-interval '1 second'
 where sent is null and sending is null and suppressed_at is null returning id`);
  assert.equal(aged.rowCount, count);
  await pool.query(`insert into socket_health values(true,now(),pg_postmaster_start_time(),true,1)
 on conflict(singleton) do update set observed=now(),connected=true`);
  await pool.query('select record_bot_sample()');
  const history = async () => (await pool.query('select * from bot_sample order by seq')).rows;
  const original = await history();
  assert.equal(original.length, 1);
  assert.equal(Number(original[0].posts), count);
  const run = await importFlow(lab, flow, 'RetireCitations114');
  for (const expected of [count, 0]) {
    const result = run();
    assert.equal(result.lastNodeExecuted, flow.nodes[1].name);
    assert.deepEqual(result.runData[result.lastNodeExecuted][0].data.main[0][0].json, {
      retired: expected,
    });
    console.log('n8n retired', expected);
  }
  assert.deepEqual(await history(), original);
  const closed = await pool.query(
    `select id from inbox where id=any($1)
 and suppressed_at is not null and sending is null and sent is null and response_ts is null and not receipt_verified`,
    [aged.rows.map((r) => r.id)],
  );
  assert.equal(closed.rowCount, count);
  const {
    rows: [observation],
  } = await pool.query('select pending_posts,clean_samples,state from bot_observation');
  assert.equal(Number(observation.pending_posts), 0);
  assert.equal(Number(observation.clean_samples), 0);
  assert.notEqual(observation.state, 'sampled_24h');
  console.log(`pending ${count} → 0, previous sample unchanged, clean samples 0, no extra posts`);
}
