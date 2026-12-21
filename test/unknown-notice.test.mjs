import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { available } from '../experiments/8/cluster.mjs';
import { trial, claim } from '../experiments/54/setup.mjs';
test(
  '근거가 없는 회신은 같은 스레드의 고정 안내만 허용하고 인용 후보와 분리한다',
  { skip: !available },
  () =>
    trial(async ({ pool, restart }) => {
      await pool.query(
        readFileSync(new URL('../experiments/150/lookup.sql', import.meta.url), 'utf8'),
      );
      const msg = '미확인 — 확정 회의록과 업무 상태를 확인해 주세요.';
      await pool.query(
        `insert into inbox(id,scope,thread,actor,intent,event_ts,reply,sent,response_ts,receipt_verified)
    values ('R','lab','1700000000.000001','U','evidence','1700000000.000001',$1,now(),'1700000001.000001',true),
    ('E','lab','1700000000.000001','U','why','1700000002.000001',$1,null,null,false)`,
        [msg],
      );
      assert.equal(await claim(pool, 'E'), 0);
      await pool.query(
        readFileSync(new URL('../experiments/158/notice.sql', import.meta.url), 'utf8'),
      );
      assert.equal((await pool.query('select 1 from lab54.pending()')).rowCount, 0);
      const db = await pool.connect();
      try {
        for (const sql of [
          "update inbox set reply=reply||'x' where id='E'",
          "update inbox set reply_snapshot='{}' where id='E'",
          "update inbox set reply_snapshot='{}' where id='R'",
          "update inbox set receipt_verified=false where id='R'",
          "update inbox set response_ts='1700000002.000001' where id='R'",
          "update inbox set actor='UX' where id='E'",
          "update inbox set scope='other' where id='R'",
          "update inbox set thread='other' where id='R'",
          "update inbox set suppressed_at=now() where id='R'",
          "insert into proposal(scope,thread,actor) select scope,thread,actor from inbox where id='R'",
          "insert into inbox select 'R2',scope,thread,actor,intent,reply,reply_snapshot,sent,sending,suppressed_at,legacy_hold,event_ts,command,response_ts,receipt_verified from inbox where id='R'",
        ]) {
          await db.query('begin');
          assert.equal((await db.query(sql)).rowCount, 1);
          assert.equal(await claim(db, 'E'), 0);
          await db.query('rollback');
        }
      } finally {
        await db.query('rollback');
        db.release();
      }
      const fresh = await restart();
      const results = await Promise.all(Array.from({ length: 6 }, () => claim(fresh, 'E')));
      assert.equal(
        results.reduce((a, b) => a + b),
        1,
      );
    }),
);
