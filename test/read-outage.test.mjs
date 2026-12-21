import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { available } from '../experiments/8/cluster.mjs';
import { observe } from '../experiments/60/setup.mjs';

const start = '2001-01-01 UTC';
test('예약 사이의 조회 실패는 복구와 재시작 후에도 관찰 구간을 끊는다', { skip: !available }, () =>
  observe(async ({ pool, restart }) => {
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
    const outcomes = ['unavailable', 'invalid', 'withdrawn', 'conflict', 'interrupted', 'older'];
    const schedule = async (first, last) =>
      pool.query(`do $$
    begin
      for i in ${first}..${last} loop
        update note_sync set scheduled_at='${start}'::timestamptz+i*interval '1 minute',scheduled_result='ready',outcome='ready';
      end loop;
    end $$`);
    await pool.query("insert into note_sync select s,'ready',null,null from unnest($1::text[]) s", [
      ['healthy', ...outcomes],
    ]);
    await schedule(0, 720);
    await pool.query("update note_sync set outcome='reading'");
    await pool.query(
      "update note_sync set outcome=case when scope='healthy' then 'ready' else scope end",
    );
    await pool.query("update note_sync set outcome='reading'");
    await pool.query("update note_sync set outcome='ready'");
    pool = await restart();
    await schedule(721, 1440);
    const healthy = await report('healthy');
    assert.equal(healthy.passed, true);
    assert.equal(healthy.samples, '1441');
    for (const scope of outcomes) {
      const r = await report(scope);
      console.log(scope, r.samples, r.overlap_seconds, r.passed);
      assert.equal(r.passed, false);
      assert.equal(r.samples, '720');
      assert.equal(r.overlap_seconds, '43140');
    }
    await pool.query("update note_sync set outcome='unavailable' where scope='healthy'");
    await pool.query("update note_sync set outcome='ready' where scope='healthy'");
    const recovered = await report('healthy');
    assert.equal(recovered.passed, false);
    assert.equal(recovered.samples, '0');
  }),
);
