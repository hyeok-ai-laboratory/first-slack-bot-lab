import { setTimeout as delay } from 'node:timers/promises';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { briefing } from '../36/briefing.mjs';
import { advance, allow, claim } from '../34/setup.mjs';
import { importFlow } from '../support/n8n.mjs';
import { plan } from '../170/check.mjs';
import { until } from '../74/events.mjs';
import { publish } from './plan.mjs';
import flow from '../../workflows/free-retry.json' with { type: 'json' };

await briefing(async (lab) => {
  let pool = lab.pool;
  await pool.query(allow);
  assert.equal((await pool.query(claim)).rowCount, 1);
  console.log('baseline: 1 ticket without cost inputs, no HTTP');
  await pool.query("update lab34.job set ticket=0,state='waiting'");
  await pool.query(readFileSync(new URL('./guard.sql', import.meta.url), 'utf8'));
  const mock = fork(new URL('../34/mock.mjs', import.meta.url), [], { env: {} });
  const closed = once(mock, 'exit');
  let hits = 0;
  mock.on('message', (m) => {
    if (m.count) hits = m.count;
  });
  try {
    const [{ port }] = await once(mock, 'message');
    assert(Number.isInteger(port) && port > 0 && port <= 65535);
    const node = flow.nodes.find((n) => n.id === 'quota');
    assert.equal(node.parameters.url, '');
    node.parameters.url = 'http://127.0.0.1:' + port + '/quota';
    const run = await importFlow(lab, flow, 'QuotaLab191', 'retry_worker');
    async function step(label, count, request) {
      assert.equal(Boolean(run().runData[node.name]), request);
      await until('mock count', () => hits >= count, 3000);
      assert.equal(hits, count);
      assert.deepEqual((await pool.query('select state,ticket from lab34.job')).rows, [
        { state: count === 2 ? 'done' : 'waiting', ticket: count },
      ]);
      console.log(label, 'requests', hits, 'new', request);
    }
    const off = JSON.stringify(plan(Date.now()));
    assert.equal(await publish(pool, off, true), false);
    await step('off', 0, false);
    await publish(pool, '');
    const free = () => JSON.stringify({ ...plan(Date.now()), llm: 'free-only' });
    await delay(25);
    const first = free();
    assert(await publish(pool, first, true));
    await step('429', 1, true);
    await pool.query(advance);
    await step('elapsed', 1, false);
    assert(await publish(pool, first, true));
    assert.equal(await publish(pool, ''), false);
    pool = await lab.restart();
    assert.equal(await publish(pool, first, true), false);
    await step('restored after restart', 1, false);
    const second = free();
    assert(await publish(pool, second));
    await step('new plan', 1, false);
    assert(await publish(pool, second, true));
    await step('fresh allowance', 2, true);
    await step('completed', 2, false);
  } finally {
    mock.kill();
    await closed;
  }
});
