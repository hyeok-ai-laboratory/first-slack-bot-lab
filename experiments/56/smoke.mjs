import { fork } from 'node:child_process';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import { importFlow } from '../support/n8n.mjs';
import { alerts } from './delivery.mjs';
import flow from '../../workflows/alert-receipt.json' with { type: 'json' };

await alerts(async (lab) => {
  const mock = fork(new URL('./mock.mjs', import.meta.url), [], { env: {} });
  const closed = once(mock, 'exit');
  try {
    const ready = once(mock, 'message', { signal: AbortSignal.timeout(10000) });
    mock.send(lab.config);
    const [port] = await ready;
    assert(Number.isInteger(port) && port > 0 && port < 65536);
    const [, rules, queue, post] = flow.nodes;
    assert.equal(post.parameters.url, '');
    post.parameters.url = 'http://127.0.0.1:' + port + '/deliver';
    const execute = await importFlow(lab, flow, 'AlertReceipt56');
    const db = lab.pool;
    async function check(added, deliveries, total) {
      const { runData } = execute();
      const rows = (n) => runData[n.name]?.[0].data.main[0].map((x) => x.json) ?? [];
      assert.deepEqual(rows(rules), [{ open_tasks: 2, ai_state: 'waiting', added }]);
      assert.equal(rows(queue).length, deliveries);
      assert.equal(rows(post).length, deliveries);
      assert(rows(post).every((p) => p.status === 'confirmed'));
      const {
        rows: [counts],
      } = await db.query(
        'select count(*)::int as attempts,count(receipt)::int as confirmed from lab56.outbox where attempted',
      );
      assert.deepEqual(counts, { attempts: total, confirmed: total });
      console.log('added', added, 'delivered', deliveries, 'confirmed', total);
    }
    await check(2, 2, 2);
    await db.query("update lab14.incident set ended_at='2030-01-01 09:00+09'");
    await check(1, 1, 3);
    await check(0, 0, 3);
    assert.deepEqual(
      (
        await db.query('select kind from lab56.outbox where receipt is not null order by kind')
      ).rows.map((x) => x.kind),
      ['recovery', 'reminder', 'urgent'],
    );
    assert.deepEqual((await db.query('select state,ticket from lab34.job')).rows, [
      { state: 'waiting', ticket: 1 },
    ]);
  } finally {
    mock.kill();
    await closed;
  }
});
