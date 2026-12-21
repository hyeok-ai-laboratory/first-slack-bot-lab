import { setTimeout as delay } from 'node:timers/promises';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { Worker } from 'node:worker_threads';
import { cluster } from '../8/cluster.mjs';
import { advance, claim } from '../34/setup.mjs';
import { importFlow } from '../support/n8n.mjs';
import { until } from '../74/events.mjs';
import { plan } from '../170/check.mjs';
import { pin } from '../181/binding.mjs';
import { publish } from '../191/plan.mjs';
import { empty } from '../206/cursor.mjs';
import { target } from '../216/access.mjs';
import { prepare } from '../216/fixture.mjs';
import { issue, restricted } from '../219/control.mjs';
import { install, guard, confirm } from './quota.mjs';
import flow from '../../workflows/free-retry.json' with { type: 'json' };

await cluster(async (lab) => {
  const { pool, home } = lab;
  await pool.query(install());
  let worker;
  async function launch(name) {
    worker = new Worker(new URL('../219/worker.mjs', import.meta.url), {
      workerData: { home, connection: await restricted(lab) },
    });
    const [{ upstream }] = await once(worker, 'message');
    const dir = join(home, name);
    prepare(dir, upstream);
    const data = { ...plan(Date.now()), llm: 'free-only' };
    const raw = JSON.stringify(data);
    const expected = pin(
      () => raw,
      () => target(upstream),
      () => Date.parse(data.start),
    );
    writeFileSync(join(dir, 'credit.json'), raw);
    writeFileSync(join(dir, 'pin'), expected);
    assert.equal(await issue(pool, dir, upstream, expected), true);
    worker.postMessage({ home: dir, expected });
    await once(worker, 'message');
    for (let i = 0; i < 60; i++) {
      if ((await pool.query('select lab217.valid() as ok')).rows[0].ok) return [raw, expected];
      await delay(50);
    }
    throw Error('no signal');
  }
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
    const run = await importFlow(lab, flow, 'QuotaSignal223', 'retry_worker');
    async function step(label, count, request) {
      assert.equal(Boolean(run().runData[node.name]), request);
      await until('mock count', () => hits >= count, 3000);
      assert.equal(hits, count);
      assert.deepEqual((await pool.query('select state,ticket from lab34.job')).rows, [
        { state: count === 2 ? 'done' : 'waiting', ticket: count },
      ]);
      console.log(label, 'requests', hits, 'new', request);
    }
    const first = await launch('first');
    assert(await publish(pool, first[0], true));
    await worker.terminate();
    worker = null;
    await delay(3200);
    assert.equal((await pool.query('select lab217.valid() as ok')).rows[0].ok, false);
    assert.equal((await pool.query(claim)).rowCount, 1);
    console.log('baseline without signal: 1 ticket, no HTTP');
    await pool.query("update lab34.job set ticket=0,state='waiting'");
    await pool.query(guard);
    await publish(pool, '');
    const second = await launch('second');
    assert.equal(await confirm(pool, ...second), true);
    await worker.terminate();
    worker = null;
    await delay(3200);
    await step('no signal', 0, false);
    await publish(pool, '');
    const third = await launch('third');
    await step('replacement', 0, false);
    assert.equal(await confirm(pool, ...third), true);
    await step('429', 1, true);
    await pool.query(advance);
    await step('elapsed without allowance', 1, false);
    assert.equal(await confirm(pool, ...third), true);
    await step('fresh allowance', 2, true);
    await step('completed', 2, false);
  } finally {
    mock.kill();
    await closed;
    await worker?.terminate();
  }
}, empty);
