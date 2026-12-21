import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { available } from '../experiments/8/cluster.mjs';
import { trial, edited } from '../experiments/54/setup.mjs';
import flow from '../workflows/lookup-search.json' with { type: 'json' };

const register = async (db) => (await db.query(flow.nodes[1].parameters.query)).rows[0].registered;

test(
  '확인된 수신함만 검색에 등록하고 별도 원문 읽기 권한을 주지 않는다',
  { skip: !available },
  () =>
    trial(async ({ pool, restart }) => {
      await pool.query(`delete from proposal;
 update lab54.binding set style='single';`);
      const snapshot = {
        lookup: 'Root',
        evidence: { noteTime: edited, name: 'A', quote: 'A → 진행' },
      };
      const reply =
        '확정 회의록 “A → 진행” · https://www.notion.so/' + 'c'.repeat(32) + ' · ' + edited;
      await pool.query(
        `insert into inbox(id,scope,thread,actor,intent,event_ts,reply,reply_snapshot,sent,response_ts,receipt_verified,command)
 values ('Root','lab','1700000000.000001','U1','evidence','1700000000.000001',$1,$2,now(),'1700000001.000001',true,'{"name":"A"}'),
 ('Child','lab','1700000000.000001','U1','why','1700000002.000001',$3,$2,null,null,false,null)`,
        [reply, snapshot, reply + '\n변경 사유 미확인 · 결정 내용만 확인했습니다.'],
      );
      for (const path of ['150/lookup.sql', '154/bind.sql'])
        await pool.query(readFileSync(new URL('../experiments/' + path, import.meta.url), 'utf8'));
      assert.equal((await pool.query('select 1 from lab54.lookup_requests')).rowCount, 1);
      const db = await pool.connect();
      try {
        for (const sql of [
          "update inbox set receipt_verified=false where id='Root'",
          "update inbox set actor='U2' where id='Child'",
          "update inbox set thread='another' where id='Child'",
          "update inbox set event_ts=response_ts where id='Child'",
          "update inbox set scope='other' where id='Root'",
          "update inbox set reply=reply||'x' where id='Child'",
          "update inbox set reply_snapshot=null where id='Root'",
          "update inbox set suppressed_at=now() where id='Child'",
          'update lab54.binding set revision=revision+1',
          "update lab16.sync set state='reading'",
          "insert into lab50.root values('1700000000.000001','CLABONLY','U2','A',2,'A → 진행',true)",
          "insert into lab50.root values('1700000000.000001','CLABONLY','U1','A',2,'A → 진행',false)",
        ]) {
          await db.query('begin');
          assert.equal((await db.query(sql)).rowCount, 1, sql);
          assert.equal(await register(db), 0, sql);
          await db.query('rollback');
        }
        await db.query('begin');
        await db.query("select 1 from inbox where id='Root' for update");
        const worker = await pool.connect();
        try {
          await worker.query("set statement_timeout='2s';set role workflow");
          assert.equal(await register(worker), 0);
          for (const table of [
            'public.inbox',
            'lab50.root',
            'lab50.question',
            'lab54.lookup_requests',
          ])
            await assert.rejects(worker.query('select * from ' + table), { code: '42501' });
        } finally {
          worker.release(true);
        }
      } finally {
        await db.query('rollback');
        db.release();
      }
      const n = await Promise.all(Array.from({ length: 6 }, () => register(pool)));
      assert.equal(
        n.reduce((a, b) => a + b),
        1,
      );
      const next = await restart();
      assert.equal(await register(next), 0);
      const result = await next.query(
        `select q.event_id,q.matched,r.active from lab50.question q join lab50.root r using(thread,channel,actor,source,revision,quote) join lab16.sync s using(ticket)`,
      );
      assert.deepEqual(result.rows, [{ event_id: 'Child', matched: false, active: true }]);
      assert.equal((await next.query('select * from lab54.pending()')).rowCount, 0);
    }),
);
