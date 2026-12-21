import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { available } from '../experiments/8/cluster.mjs';
import { observe } from '../experiments/60/setup.mjs';

const start = '2001-01-01 UTC';
test('수신기와 확정 회의록 예약 수집이 겹친 24시간만 통과한다', { skip: !available }, () =>
  observe(async ({ pool }) => {
    await pool.query(
      'create table note_sync(scope text primary key, outcome text, scheduled_at timestamptz, scheduled_result text)',
    );
    await pool.query(
      readFileSync(new URL('../experiments/85/observe.sql', import.meta.url), 'utf8'),
    );
    await pool.query(`do $$
 declare t timestamptz;
 begin
 for i in 0..1440 loop
  t:='${start}'::timestamptz+i*interval '1 minute';
  insert into lab60.socket values(true,t,'${start}',true,1) on conflict(singleton) do update set observed=t;
  insert into lab26.pulse values(default,t,'${start}');
 end loop;
 end $$`);
    const report = async (scope, delta = 0) =>
      (
        await pool.query(
          "select * from lab85.report($1,'2001-01-02 UTC'::timestamptz+$2*interval '1 second',$3)",
          [scope, delta, start],
        )
      ).rows[0];
    const schedule = async (scope, offset = 0, failure = -1, skip = -1) => {
      await pool.query(`insert into note_sync values($1,'ready',null,null)`, [scope]);
      for (let i = 0; i <= 1440; i++) {
        if (i === skip) continue;
        await pool.query(
          `update note_sync set scheduled_at=$2,scheduled_result=$3 where scope=$1`,
          [
            scope,
            new Date(Date.parse(start) + 60000 * i + 1000 * offset),
            i === failure ? 'unavailable' : 'ready',
          ],
        );
      }
    };
    assert.equal((await report('empty')).passed, false);
    await schedule('gap', 0, -1, 720);
    await schedule('failed', 0, 720);
    await schedule('early', -15);
    await schedule('ready');
    await pool.query("update note_sync set outcome='ready',scheduled_at=scheduled_at");
    for (const scope of ['gap', 'failed', 'early', 'ready']) {
      const r = await report(scope);
      console.log(scope, r.receiver, r.samples, r.overlap_seconds, r.passed);
      assert.equal(r.receiver, 'sampled_24h');
      assert.equal(r.passed, scope === 'ready');
      assert.equal(r.samples, ['gap', 'failed'].includes(scope) ? '720' : '1441');
      if (scope === 'early') assert.equal(r.overlap_seconds, '86385');
    }
    await pool.query("update note_sync set outcome='reading' where scope='ready'");
    assert.equal((await report('ready')).passed, false);
    await pool.query("update note_sync set outcome='ready' where scope='ready'");
    assert.equal((await report('ready')).passed, true);
    await pool.query("update note_sync set scheduled_result='unavailable' where scope='ready'");
    assert.equal((await report('ready')).samples, '0');
    await pool.query(
      "update note_sync set scheduled_at=scheduled_at+interval '60 seconds',scheduled_result='withdrawn' where scope='ready'",
    );
    assert.equal((await report('ready', 60)).samples, '0');
    await pool.query("update note_sync set outcome='ready' where scope='ready'");
    assert.equal((await report('ready', 60)).passed, false);
  }),
);
