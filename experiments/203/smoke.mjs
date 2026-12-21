import assert from 'node:assert/strict';
import { cluster } from '../8/cluster.mjs';
import { importFlow } from '../support/n8n.mjs';
import { batch, schema } from './batch.mjs';

await cluster(
  async (lab) => {
    let db = lab.pool;
    await db.query(schema());
    const add = "insert into lab16.source select source,1,true,task||' → 진행' from lab16.target";
    await db.query(add);
    const flow = batch();
    const execute = await importFlow(lab, flow, 'NoteBatchLab203');
    async function check(outcome, total, citations, last = 120) {
      const r = execute();
      const result = (id) =>
        r.runData[flow.nodes.find((n) => n.id === id).name][0].data.main[0][0].json;
      const ticket = result('begin').ticket;
      for (let i = 0; i < 6; i++) {
        const part = result('part' + i);
        assert.equal(part.ticket, ticket);
        assert.equal(part.pages.length, i === 5 ? last : 20 * (i + 1));
      }
      assert.deepEqual(result('save'), { outcome });
      const { rows } = await db.query(
        "select (select count(*)::int from lab16.history) as total,count(*)::int as citations,count(*) filter(where id='D001')::int as first from lab16.citable",
      );
      assert.deepEqual(rows, [{ total, citations, first: citations === 120 ? 1 : 0 }]);
      console.log(outcome, last, total, citations);
    }
    await check('ready', 120, 120);
    await db.query(
      "delete from lab16.source where id>'D100';update lab16.source set revision=2,confirmed=false where id='D001'",
    );
    await check('incomplete', 120, 0, 100);
    db = await lab.restart();
    await db.query('truncate lab16.source;' + add);
    await check('stale', 120, 0);
    await db.query("update lab16.source set revision=2,confirmed=false where id='D001'");
    await check('ready', 121, 119);
    await check('ready', 121, 119);
    await db.query("update lab16.source set revision=2,decision='B → 완료' where id='D120'");
    await check('task_conflict', 121, 0);
    await db.query("update lab16.source set revision=3,decision='B → 진행' where id='D120'");
    await check('ready', 122, 119);
  },
  new URL('./empty.sql', import.meta.url),
);
