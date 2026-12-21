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

test(
  '수신과 회의록 수집의 공통 하루만 인정하고 수동 장애 뒤에는 새 예약부터 센다',
  { skip: !available },
  () =>
    run(async ({ pool }) => {
      await pool.query(`create or replace view bot_now as select '2001-01-02 UTC'::timestamptz as observed,
 '2001-01-01 UTC'::timestamptz as boot,1::bigint as generation,'connected'::text as link,0::bigint as posts,0::bigint as writes;
 insert into bot_sample(observed,boot,generation,link,posts,writes)
 select boot+n*interval '1 minute',boot,generation,link,posts,writes from bot_now cross join generate_series(0,1440)n order by n;
 insert into note_sync(scope,checked,outcome) select s,now(),'reading' from unnest(array['ok','early','gap','failed'])s;
 do $$ begin
 for i in 0..1440 loop
   update note_sync set outcome='reading';
   update note_sync set outcome='ready',scheduled_result='ready',
    scheduled_at='2001-01-01 UTC'::timestamptz+i*interval '1 minute'-
      case when scope='early' then interval '15 seconds' else interval '0' end
    where scope<>'gap' or i<>720;
   if i=720 then
     update note_sync set outcome='unavailable' where scope='failed';
     update note_sync set outcome='ready';
   end if;
 end loop;
 end $$;`);
      const read = async (scope = 'ok') =>
        (
          await pool.query(
            'select run_samples,overlap_seconds,sampled_24h from joint_observation where scope=$1',
            [scope],
          )
        ).rows[0];
      const full = { run_samples: '1441', overlap_seconds: '86400', sampled_24h: true };
      assert.deepEqual(await read(), full);
      assert.deepEqual(await read('early'), {
        ...full,
        overlap_seconds: '86385',
        sampled_24h: false,
      });
      for (const s of ['gap', 'failed'])
        assert.deepEqual(await read(s), {
          run_samples: '720',
          overlap_seconds: '43140',
          sampled_24h: false,
        });
      await pool.query("update note_sync set outcome='reading'");
      assert.equal((await read()).sampled_24h, false);
      await pool.query("update note_sync set outcome='ready'");
      assert.deepEqual(await read(), full);
      await pool.query('update bot_sample set writes=1 where seq=721');
      assert.equal((await read()).sampled_24h, false);
      await pool.query(
        "update note_sync set outcome='conflict';update note_sync set outcome='ready'",
      );
      assert.equal((await read()).run_samples, '0');
      await pool.query("update note_sync set scheduled_at=scheduled_at+interval '1 minute'");
      assert.equal((await read()).run_samples, '1');
      await pool.query("update note_sync set scheduled_at=scheduled_at-interval '2 minutes'");
      assert.equal((await read()).run_samples, '1');
    }),
);

test('이전 수신기가 기존 6열 뷰를 다시 설치하고 재업그레이드할 수 있다', { skip: !available }, () =>
  run(async ({ pool }) => {
    await pool.query(`create or replace view bot_observation as
 select 'empty'::text as state,null::timestamptz as latest,0::bigint as clean_samples,
  0::bigint as clean_seconds,0::bigint as pending_posts,0::bigint as pending_writes`);
    await pool.query(readFileSync(schema, 'utf8'));
    await connect(pool);
    await record(pool);
    assert.equal((await report(pool)).state, 'collecting');
  }),
);
