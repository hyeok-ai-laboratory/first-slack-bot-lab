import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { available, cluster } from '../experiments/8/cluster.mjs';
import flow from '../workflows/team.json' with { type: 'json' };

const schema = new URL('../team/schema.sql', import.meta.url);
const run = (fn) => cluster(fn, schema);
const report = async (db) => (await db.query('select * from bot_observation')).rows[0];
const record = async (db) => (await db.query('select record_bot_sample() as ok')).rows[0].ok;
const connect = async (db) =>
  db.query(`insert into socket_health values(true,clock_timestamp(),pg_postmaster_start_time(),true,1)
on conflict(singleton) do update set observed=clock_timestamp(),boot=pg_postmaster_start_time(),connected=true`);

test('예약 노드는 기록 전용이며 응답 단계와 연결되지 않는다', () => {
  const timer = flow.nodes.find((n) => n.type === 'n8n-nodes-base.scheduleTrigger');
  const observer = flow.nodes.find((n) => n.parameters.step === 'observe');
  assert.deepEqual(timer.parameters.rule.interval, [{ field: 'minutes', minutesInterval: 1 }]);
  assert.deepEqual(flow.connections[timer.name].main, [
    [{ node: observer.name, type: 'main', index: 0 }],
  ]);
  assert.equal(observer.type, 'CUSTOM.team');
  assert.equal(flow.connections[observer.name], undefined);
});

test('단절과 만료, 세대 교체, DB 재시작, 중복 예약을 구분한다', { skip: !available }, () =>
  run(async ({ pool, restart }) => {
    assert.equal((await report(pool)).state, 'empty');
    await connect(pool);
    const calls = await Promise.all(Array.from({ length: 6 }, () => record(pool)));
    const count = await pool.query(
      "select count(*)::int as n,count(distinct date_trunc('minute',observed at time zone 'UTC'))::int as minutes from bot_sample",
    );
    assert.equal(count.rows[0].n, count.rows[0].minutes);
    assert.equal(calls.filter(Boolean).length, count.rows[0].minutes);
    assert.equal((await report(pool)).state, 'collecting');
    await pool.query('update socket_health set connected=false');
    assert.equal((await report(pool)).state, 'offline');
    await pool.query("update socket_health set observed=now()-interval '31 seconds'");
    assert.equal((await report(pool)).state, 'missing');
    await connect(pool);
    await pool.query('update socket_health set generation=2');
    assert.equal((await report(pool)).state, 'reconnected');
    const db = await restart();
    await db.query(readFileSync(schema, 'utf8'));
    assert.equal((await report(db)).state, 'restarted');
    assert(await record(db));
    assert.equal((await report(db)).state, 'missing');
  }),
);

test(
  '미확인 쓰기와 전송, 소진된 요청은 발송 직후에도 다음 정상 표본까지 보류한다',
  { skip: !available },
  () =>
    run(async ({ pool }) => {
      await connect(pool);
      await pool.query(`insert into inbox(id,scope,actor,thread,intent,attempts,next_try,sending,suppressed_at) values
 ('a','s','u','t','preview',5,now(),null,null),
 ('b','s','u','t','preview',1,now(),now(),null),
 ('c','s','u','t','preview',0,now()-interval '90 seconds',null,null),
 ('d','s','u','t','preview',5,now(),null,now()),
 ('e','s','u','t','preview',4,now(),null,null);
 insert into proposal(scope,thread,actor,snapshot,state) values('s','t','u','{}','writing');
 insert into task_requests(scope,thread,actor,event_id,snapshot,state) values('s','t','u','a','{}','writing');`);
      await record(pool);
      const r = await report(pool);
      assert.deepEqual(
        [r.state, r.pending_posts, r.pending_writes, r.clean_samples],
        ['unconfirmed', '3', '2', '0'],
      );
      await pool.query(
        "update inbox set sent=now();update task_requests set state='applied';update proposal set state='applied'",
      );
      assert.equal((await report(pool)).state, 'unconfirmed');
    }),
);

test(
  '가상 하루의 누락·세대 교체·시계 역행과 오래된 기록은 연속 정상으로 인정하지 않는다',
  { skip: !available },
  () =>
    run(async ({ pool }) => {
      await pool.query(`create or replace view bot_now as select '2001-01-02 UTC'::timestamptz as observed,
 '2001-01-01 UTC'::timestamptz as boot,1::bigint as generation,'connected'::text as link,0::bigint as posts,0::bigint as writes;
 insert into bot_sample(observed,boot,generation,link,posts,writes)
 select boot+n*interval '1 minute',boot,generation,link,posts,writes from bot_now cross join generate_series(0,1440)n order by n;`);
      const day = await report(pool);
      assert.deepEqual(
        [day.state, day.clean_samples, day.clean_seconds],
        ['sampled_24h', '1441', '86400'],
      );
      const db = await pool.connect();
      try {
        for (const [change, state] of [
          ['delete from bot_sample where seq=700', 'collecting'],
          ['update bot_sample set generation=2 where seq=700', 'collecting'],
          ['update bot_sample set writes=1 where seq=700', 'collecting'],
          [
            "update bot_sample set observed=observed-interval '2 minutes' where seq=700",
            'collecting',
          ],
          [
            "update bot_sample set observed=observed+interval '31 seconds' where seq=700",
            'collecting',
          ],
          ['delete from bot_sample where seq>=1440', 'stale'],
          [
            "update bot_sample set observed=observed+interval '1 second' where seq=1441",
            'clock_error',
          ],
        ]) {
          await db.query('begin');
          try {
            await db.query(change);
            assert.equal((await report(db)).state, state, change);
          } finally {
            await db.query('rollback');
          }
        }
      } finally {
        db.release();
      }
    }),
);
