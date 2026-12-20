import assert from 'node:assert/strict';
import flow from '../../workflows/rule-reminders.json' with { type: 'json' };
import { cluster } from '../8/cluster.mjs';
import { importFlow } from '../support/n8n.mjs';
await cluster(
  async (lab) => {
    const execute = await importFlow(lab, flow, 'RuleReminders14');
    const name = flow.nodes[1].name;
    function check(added) {
      const result = execute();
      assert.equal(result.lastNodeExecuted, name);
      const rows = result.runData[name][0].data.main[0].map((item) => item.json);
      assert.deepEqual(rows, [{ open_tasks: 2, ai_state: 'waiting', added }]);
      console.log(rows[0]);
    }
    check(2);
    await lab.pool.query("update lab14.incident set ended_at='2030-01-01 09:00+09'");
    check(1);
    check(0);
    const { rows } = await lab.pool.query('select kind,subject from lab14.candidate order by kind');
    assert.deepEqual(rows, [
      { kind: 'recovery', subject: 'outage' },
      { kind: 'reminder', subject: 'due' },
      { kind: 'urgent', subject: 'outage' },
    ]);
  },
  new URL('./rules.sql', import.meta.url),
);
