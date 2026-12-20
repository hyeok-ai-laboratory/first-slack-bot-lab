import assert from 'node:assert/strict';
import test from 'node:test';
import { available, cluster } from '../experiments/8/cluster.mjs';
import flow from '../workflows/rule-reminders.json' with { type: 'json' };
const sql = flow.nodes[1].parameters.query;
const schema = new URL('../experiments/14/rules.sql', import.meta.url);
const tick = async (db) => (await db.query(sql)).rows[0];

test('수동 실행과 DB 외에 모델 호출이나 발송 노드가 없다', () => {
  assert.equal(flow.active, false);
  assert.deepEqual(
    flow.nodes.map((n) => n.type),
    ['n8n-nodes-base.manualTrigger', 'n8n-nodes-base.postgres', 'n8n-nodes-base.stickyNote'],
  );
  assert.equal(sql, 'select * from lab14.tick()');
});

test(
  '무료 잔량 0에서 동시 실행 6건, 복구와 재시작 후 후보가 중복되지 않는다',
  { skip: !available },
  async () => {
    await cluster(async ({ pool, restart }) => {
      const control = await pool.query(
        "select id from lab14.task cross join lab14.scenario where free_remaining>0 and state='open'",
      );
      assert.equal(control.rowCount, 0);
      async function burst(db, added) {
        const results = await Promise.all(Array.from({ length: 6 }, () => tick(db)));
        for (const r of results) {
          assert.equal(r.ai_state, 'waiting');
          assert.equal(r.open_tasks, 2);
        }
        assert.equal(
          results.reduce((sum, r) => sum + r.added, 0),
          added,
        );
      }
      await burst(pool, 2);
      await pool.query("update lab14.incident set ended_at='2030-01-01 09:01+09'");
      await burst(pool, 0);
      await pool.query("update lab14.scenario set observed_at=observed_at+interval '1 minute'");
      await burst(pool, 2);
      const recovered = await restart();
      await burst(recovered, 0);
      const { rows } = await recovered.query(
        'select kind,subject from lab14.candidate order by kind,subject',
      );
      assert.deepEqual(rows, [
        { kind: 'recovery', subject: 'outage' },
        { kind: 'reminder', subject: 'due' },
        { kind: 'reminder', subject: 'future' },
        { kind: 'urgent', subject: 'outage' },
      ]);
    }, schema);
  },
);

test(
  '과거에 해소된 미관측 장애는 제외하고 롤백 뒤 같은 후보를 복구한다',
  { skip: !available },
  async () => {
    await cluster(async ({ pool }) => {
      await pool.query("update lab14.incident set ended_at='2030-01-01 09:00+09'");
      const c = await pool.connect();
      try {
        await c.query('set role workflow');
        await c.query('begin');
        assert.equal((await tick(c)).added, 1);
        await c.query('rollback');
        assert.equal((await tick(c)).added, 1);
        assert.equal((await tick(c)).added, 0);
        for (const q of [
          'delete from lab14.candidate',
          'update lab14.scenario set free_remaining=0',
          'delete from lab14.task',
        ])
          await assert.rejects(c.query(q), { code: '42501' });
      } finally {
        c.release(true);
      }
      assert.deepEqual((await pool.query('select kind,subject from lab14.candidate')).rows, [
        { kind: 'reminder', subject: 'due' },
      ]);
    }, schema);
  },
);
