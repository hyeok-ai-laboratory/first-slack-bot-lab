import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { available } from '../experiments/8/cluster.mjs';
import { trial } from '../experiments/54/setup.mjs';
import { refresh } from '../experiments/18/setup.mjs';
import { pages } from '../experiments/48/sample.mjs';

const retire = async (db) => (await db.query('select lab114.retire() as n')).rows[0].n;

test(
  '이전 검색의 조회 답변만 종료하고 접수 불명, 변경된 근거와 처리 중인 행은 보존한다',
  { skip: !available },
  () =>
    trial(async ({ pool, restart }, prepare) => {
      await pool.query(
        readFileSync(new URL('../experiments/114/retire.sql', import.meta.url), 'utf8'),
      );
      await pool.query("delete from proposal;update lab54.binding set style='single'");
      assert(await prepare('Old'));
      await pool.query(`update inbox set event_ts='1700000002.000001',
 reply=reply||' · '||(reply_snapshot->>'noteTime'),
 reply_snapshot=jsonb_build_object('lookup','Root','evidence',reply_snapshot) where id='Old';
 insert into inbox(id,scope,thread,actor,intent,event_ts,reply,reply_snapshot,sent,receipt_verified,response_ts,command)
 select 'Root',scope,thread,actor,'evidence',thread,reply,reply_snapshot,now(),true,'1700000001.000001','{"name":"A"}'
 from inbox where id='Old';
 update inbox set reply=reply||E'\\n변경 사유 미확인 · 결정 내용만 확인했습니다.' where id='Old'`);
      await pool.query(
        readFileSync(new URL('../experiments/150/lookup.sql', import.meta.url), 'utf8'),
      );
      assert.equal(await retire(pool), 0);
      const writer = await pool.connect();
      try {
        await writer.query('begin');
        assert.equal(
          (await writer.query("update inbox set sending=now() where id='Old'")).rowCount,
          1,
        );
        assert.equal(await refresh(writer, pages), 'ready');
        assert.equal(await retire(writer), 0);
      } finally {
        await writer.query('rollback');
        writer.release();
      }

      assert.equal(await refresh(pool, pages), 'ready');
      const cases = [
        "update inbox set receipt_verified=false where id='Root'",
        "update inbox set actor='someone' where id='Root'",
        "update inbox set thread='other' where id='Root'",
        "update inbox set scope='other' where id='Root'",
        "update inbox set sent=null where id='Root'",
        "update inbox set response_ts=event_ts where id='Old'",
        "update inbox set response_ts='1700000003.000001' where id='Root'",
        "update inbox set command=null where id='Root'",
        "update inbox set reply=reply||'!' where id='Old'",
        "update inbox set legacy_hold=true where id='Old'",
        'update inbox set reply_snapshot=reply_snapshot||\'{"quote":"A → 진행","noteTime":"2030-01-01T00:00:00.000Z"}\'::jsonb where id=\'Old\'',
        "update lab50.question set matched=false where event_id='Old'",
        "update lab54.binding set edited='other'",
      ];
      const db = await pool.connect();
      try {
        for (const sql of cases) {
          await db.query('begin');
          assert.equal((await db.query(sql)).rowCount, 1, sql);
          assert.equal(await retire(db), 0, sql);
          await db.query('rollback');
        }
        for (const id of ['Old', 'Root']) {
          await db.query('begin');
          await db.query('select id from inbox where id=$1 for update', [id]);
          const other = await pool.connect();
          try {
            await other.query("set statement_timeout='2s'");
            assert.equal(await retire(other), 0);
          } finally {
            other.release(true);
          }
          await db.query('rollback');
        }
      } finally {
        await db.query('rollback');
        db.release();
      }
      const before = (await pool.query('select * from inbox order by id')).rows;
      const counts = await Promise.all(Array.from({ length: 6 }, () => retire(pool)));
      assert.equal(
        counts.reduce((a, b) => a + b),
        1,
      );
      const again = await restart();
      assert.equal(await retire(again), 0);
      const after = (await again.query('select * from inbox order by id')).rows;
      assert(after[0].suppressed_at);
      after[0].suppressed_at = null;
      assert.deepEqual(after, before);
    }),
);
