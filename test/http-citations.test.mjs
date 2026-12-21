import test from 'node:test';
import assert from 'node:assert/strict';
import { cluster, available } from '../experiments/8/cluster.mjs';
import { importFlow } from '../experiments/support/n8n.mjs';
import { empty } from '../experiments/206/cursor.mjs';
import { install, permissions } from '../experiments/213/paired.mjs';

test('지정 수집 역할의 이름과 다른 값은 연결을 만들기 전에 거부한다', async () => {
  for (const role of ['Collector', 'collector ', 'collector;', ['collector']]) {
    await assert.rejects(importFlow({}, {}, 'CollectLab213', role), { code: 'ERR_ASSERTION' });
  }
});

test('임시 DB 재시작 뒤에도 조회와 수집이 서로의 역할을 사용할 수 없다', { skip: !available }, () =>
  cluster(async (lab) => {
    let db = lab.pool;
    await db.query(install());
    async function check() {
      assert.deepEqual(await permissions(db), {
        collect: true,
        answer_as_collector: false,
        answer: true,
        start_as_reader: false,
        save_as_reader: false,
        all_notes: false,
      });
      const c = await db.connect();
      try {
        for (const [role, query] of [
          ['collector', "select * from lab50.answer('a','b','c','d')"],
          ['workflow', 'select * from lab16.start_scan()'],
          ['workflow', "select * from lab16.receive(1,1,'{}')"],
          ['workflow', 'select * from lab16.citable'],
        ]) {
          await c.query('begin');
          await c.query('set local role ' + role);
          await assert.rejects(c.query(query), { code: '42501' });
          await c.query('rollback');
        }
      } finally {
        c.release(true);
      }
    }
    await check();
    db = await lab.restart();
    await check();
  }, empty),
);
