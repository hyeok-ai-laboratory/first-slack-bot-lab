import { fork } from 'node:child_process';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { importFlow } from '../support/n8n.mjs';
import { queued, allow, advance } from './setup.mjs';
import flow from '../../workflows/free-retry.json' with { type: 'json' };
await queued(async (lab) => {
  const mock = fork(new URL('./mock.mjs', import.meta.url), [], { env: {} });
  const closed = once(mock, 'exit');
  let calls = 0;
  mock.on('message', (m) => {
    if (m.count) calls = m.count;
  });
  try {
    const [{ port }] = await once(mock, 'message');
    assert.ok(Number.isInteger(port) && port > 0 && port <= 65535);
    const node = (id) => flow.nodes.find((n) => n.id === id);
    assert.equal(node('quota').parameters.url, '');
    node('quota').parameters.url = 'http://127.0.0.1:' + port + '/quota';
    const execute = await importFlow(lab, flow, 'QuotaLab34');
    let db = lab.pool;
    async function check(expected, hits, added, requested) {
      const { runData } = execute();
      assert.deepEqual(runData[node('rules').name][0].data.main[0][0].json, {
        open_tasks: 2,
        added,
      });
      assert.equal(Boolean(runData[node('quota').name]), requested);
      const {
        rows: [row],
      } = await db.query('select state,ticket from lab34.job');
      assert.equal(row.state, expected);
      assert.equal(row.ticket, hits);
      for (let i = 0; i < 50 && calls < hits; i++) await delay(20);
      assert.equal(calls, hits);
      console.log(expected, 'requests', hits, 'open', 2, 'added', added);
    }
    await db.query(allow);
    await check('waiting', 1, 2, true);
    db = await lab.restart();
    await db.query("update lab14.incident set ended_at='2030-01-01 09:00+09'");
    await db.query(advance);
    await check('waiting', 1, 2, false);
    await db.query(allow);
    await check('done', 2, 0, true);
    await check('done', 2, 0, false);
  } finally {
    mock.kill();
    await closed;
  }
});
