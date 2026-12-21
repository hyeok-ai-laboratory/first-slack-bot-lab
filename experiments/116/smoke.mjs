import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { importFlow } from '../support/n8n.mjs';
import { allow, advance } from '../34/setup.mjs';
import { briefing, refresh } from '../36/briefing.mjs';
import { sample } from '../36/sample.mjs';
import { until } from '../74/events.mjs';
import retry from '../../workflows/free-retry.json' with { type: 'json' };
import view from '../../workflows/safe-briefing.json' with { type: 'json' };
import { receiver } from './receiver.mjs';

await briefing(async (lab) => {
  const mock = fork(new URL('../34/mock.mjs', import.meta.url), [], { env: {} });
  const closed = once(mock, 'exit');
  let hits = 0;
  mock.on('message', (m) => {
    if (m.count) hits = m.count;
  });
  try {
    const [{ port }] = await once(mock, 'message');
    assert.ok(Number.isInteger(port) && port > 0 && port <= 65535);
    const node = retry.nodes.find((n) => n.id === 'quota');
    assert.equal(node.parameters.url, '');
    node.parameters.url = 'http://127.0.0.1:' + port + '/quota';
    const run = await importFlow(lab, retry, 'RetryLab116', 'retry_worker');
    const read = await importFlow(lab, view, 'ReadLab116');
    let pool = lab.pool;
    async function check(state, ticket, request) {
      const { runData } = run();
      assert.equal(Boolean(runData[node.name]), request);
      const { rows } = await pool.query(
        'select state,ticket,free_until is null as consumed from lab34.job',
      );
      assert.deepEqual(rows, [{ state, ticket, consumed: true }]);
      await until('request count', async () => hits >= ticket, 3000);
      assert.equal(hits, ticket);
      console.log(state, 'requests', hits, 'new request', request);
    }
    await pool.query(allow);
    await check('waiting', 1, true);
    pool = await lab.restart();
    await pool.query(advance);
    await check('waiting', 1, false);
    await refresh(pool, sample);
    const name = view.nodes.find((n) => n.id === 'read').name;
    assert.deepEqual(read().runData[name][0].data.main[0][0].json, {
      model: 'waiting',
      coverage: 'linked',
      task: '진행',
      issue: 'OPEN',
      pr: 'MERGED',
      project: '대기',
    });
    await receiver({ ...lab, pool });
    await check('waiting', 1, false);
    await pool.query(allow);
    await check('done', 2, true);
    await check('done', 2, false);
  } finally {
    mock.kill();
    await closed;
  }
});
