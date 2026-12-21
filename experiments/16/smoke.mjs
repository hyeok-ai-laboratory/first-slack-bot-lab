import assert from 'node:assert/strict';
import { cluster } from '../8/cluster.mjs';
import { importFlow } from '../support/n8n.mjs';
import flow from '../../workflows/note-history.json' with { type: 'json' };
await cluster(
  async (lab) => {
    const { pool } = lab;
    await pool.query(
      "insert into lab16.source values ('A',1,true,'A → 진행'),('B',2,false,'B → 완료')",
    );
    const execute = await importFlow(lab, flow, 'NoteHistoryLab16');
    async function check(outcome, total, citations) {
      const result = execute();
      const name = flow.nodes.find((n) => n.id === 'save').name;
      assert.equal(result.lastNodeExecuted, name);
      assert.deepEqual(
        result.runData[name][0].data.main[0].map((i) => i.json),
        [{ outcome }],
      );
      const { rows } = await pool.query(
        'select (select count(*)::int from lab16.history) as total,(select count(*)::int from lab16.citable) as citations',
      );
      assert.deepEqual(rows, [{ total, citations }]);
      console.log(outcome, rows[0]);
    }
    await check('ready', 2, 1);
    await pool.query(
      "delete from lab16.source where id='B'; update lab16.source set revision=2,confirmed=false where id='A'",
    );
    await check('incomplete', 2, 0);
    await pool.query("insert into lab16.source values ('B',2,false,'B → 완료')");
    await pool.query("update lab16.source set revision=1,confirmed=true where id='A'");
    await check('stale', 2, 0);
    await pool.query("update lab16.source set revision=2,confirmed=false where id='A'");
    await check('ready', 3, 0);
    await check('ready', 3, 0);
    await pool.query("update lab16.source set revision=3,confirmed=true where id='A'");
    await check('ready', 4, 1);
    await pool.query(
      "update lab16.source set revision=4,confirmed=false,decision=null where id='A'",
    );
    await check('invalid', 4, 0);
    await pool.query(
      "update lab16.source set revision=3,confirmed=true,decision='A → 진행' where id='A'",
    );
    await check('stale', 4, 0);
    await pool.query("update lab16.source set revision=4 where id='A'");
    await check('conflict', 4, 0);
    await pool.query("update lab16.source set revision=5 where id='A'");
    await check('ready', 5, 1);
  },
  new URL('./history.sql', import.meta.url),
);
