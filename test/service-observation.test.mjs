import test from 'node:test';
import assert from 'node:assert/strict';
import { available } from '../experiments/8/cluster.mjs';
import { observe, socket, tick } from '../experiments/60/setup.mjs';
import flow from '../workflows/service-observation.json' with { type: 'json' };

const query = flow.nodes[1].parameters.query;
async function sample(db, start, end, condition = 'true') {
  await db.query(`do $$
    declare at_time timestamptz; boot_time timestamptz:='2001-01-01 UTC';
    begin
      for n in ${start}..${end} loop
        at_time:=boot_time+n*interval '1 minute';
        insert into lab60.socket values(true,at_time,boot_time,${condition},1)
          on conflict(singleton) do update set observed=excluded.observed,connected=excluded.connected;
        insert into lab26.pulse values(default,at_time,boot_time);
      end loop;
    end $$`);
}
async function report(db, min) {
  const {
    rows: [r],
  } = await db.query(
    "select * from lab60.report('2001-01-01 UTC'::timestamptz+$1*interval '1 minute','2001-01-01 UTC')",
    [min],
  );
  return r;
}

test('DB가 정상이어도 단절과 미확인 처리 이후 새 구간을 요구한다', { skip: !available }, () =>
  observe(async ({ pool }) => {
    await sample(pool, 0, 1439, 'n not between 719 and 728');
    await pool.query(
      "insert into inbox(sending) values(now()); insert into proposal values('writing')",
    );
    await sample(pool, 1440, 1440);
    const r = await report(pool, 1440);
    assert.equal(r.db_state, 'coverage_24h');
    assert.equal(r.service_state, 'unconfirmed');
    assert.deepEqual(
      [r.offline, r.pending_posts, r.pending_writes, r.clean_samples],
      ['10', 1, 1, '0'],
    );
    console.log(
      'synthetic',
      r.db_state,
      r.service_state,
      r.offline,
      r.pending_posts,
      r.pending_writes,
    );
    await pool.query(
      "update inbox set sent=now(),sending=null;update proposal set state='applied'",
    );
    assert.equal((await report(pool, 1440)).service_state, 'unconfirmed');
    await sample(pool, 1441, 2880);
    assert.equal((await report(pool, 2880)).service_state, 'collecting');
    await sample(pool, 2881, 2881);
    const recovered = await report(pool, 2881);
    assert.deepEqual(
      [recovered.service_state, recovered.clean_samples, recovered.clean_seconds],
      ['sampled_24h', '1441', '86400'],
    );
    await pool.query('delete from lab60.sample where seq=2000');
    const missing = await report(pool, 2881);
    assert.deepEqual([missing.service_state, missing.missing], ['collecting', '1']);
  }),
);

test(
  '단절과 소켓 교체, 분 누락, 미래·만료된 상태를 정상으로 계산하지 않는다',
  { skip: !available },
  () =>
    observe(async ({ pool }) => {
      await sample(pool, 0, 1440);
      const state = async () => (await report(pool, 1440)).service_state;
      assert.equal(await state(), 'sampled_24h');
      for (const [sql, expected] of [
        ["update lab60.socket set observed=observed-interval '30.001 seconds'", 'missing'],
        ["update lab60.socket set observed=observed+interval '1 second'", 'missing'],
        ['update lab60.socket set connected=false', 'offline'],
        ['update lab60.socket set generation=2', 'reconnected'],
        ['insert into inbox(legacy_hold) values(true)', 'unconfirmed'],
        ["insert into proposal values('writing')", 'unconfirmed'],
        ['update lab60.sample set connected=false where seq=720', 'collecting'],
        [
          'update lab60.sample set generation=2 where seq>=720;update lab60.socket set generation=2',
          'collecting',
        ],
        [
          "update lab26.pulse set observed=observed-interval '1 second' where seq=720",
          'collecting',
        ],
        ['delete from lab60.sample where seq=1441', 'missing'],
      ]) {
        const c = await pool.connect();
        try {
          await c.query('begin');
          await c.query(sql);
          assert.equal((await report(c, 1440)).service_state, expected, sql);
        } finally {
          await c.query('rollback');
          c.release();
        }
      }
      assert.equal((await report(pool, 1442)).service_state, 'stale');
    }),
);

test(
  '제한된 역할은 시각이나 상태를 꾸미지 못하고 DB 재시작은 이전 연결을 무효화한다',
  { skip: !available },
  () =>
    observe(async ({ pool, restart }) => {
      assert.equal(flow.nodes[3].parameters.query, tick);
      const c = await pool.connect();
      try {
        await c.query('set role workflow');
        assert.equal((await c.query(query)).rows[0].service_state, 'empty');
        assert.equal((await c.query(tick)).rows[0].recorded, true);
        await socket(pool, true);
        const {
          rows: [r],
        } = await c.query(query);
        assert.deepEqual(r, {
          db_state: 'collecting',
          service_state: 'missing',
          clean_samples: 0,
          clean_seconds: 0,
          missing: 1,
          offline: 0,
          pending_posts: 0,
          pending_writes: 0,
        });
        for (const sql of [
          'select * from public.inbox',
          'select * from lab60.socket',
          'select * from lab60.write_states',
          'select * from lab60.sample',
          'update lab60.socket set connected=true',
          'select * from lab60.report(now(),now())',
          'select * from lab60.pending_at(now())',
        ])
          await assert.rejects(c.query(sql), { code: '42501' });
      } finally {
        c.release(true);
      }
      const db = await restart();
      assert.equal((await db.query(query)).rows[0].service_state, 'restarted');
      await db.query(tick);
      assert.equal((await db.query(query)).rows[0].service_state, 'missing');
    }),
);

test('시계 역행 직후 첫 정상 기록의 경과 시간은 0초다', { skip: !available }, () =>
  observe(async ({ pool }) => {
    await sample(pool, 0, 3);
    await sample(pool, 1, 1);
    const r = await report(pool, 1);
    assert.equal(r.clean_samples, '1');
    assert.equal(r.clean_seconds, '0');
    await sample(pool, 2, 2);
    assert.equal((await report(pool, 2)).clean_seconds, '60');
  }),
);

test(
  '5회 소진과 정체가 있으면 24시간 통과를 차단하고 복구 후 다시 센다',
  { skip: !available },
  () =>
    observe(async ({ pool }) => {
      await pool.query(
        `insert into inbox(attempts,next_try) values(5,'2001-01-01 UTC'),(0,'2001-01-01 UTC')`,
      );
      await sample(pool, 0, 1440);
      const stalled = await report(pool, 1440);
      assert.deepEqual(
        [stalled.db_state, stalled.service_state, stalled.clean_samples, stalled.pending_posts],
        ['coverage_24h', 'unconfirmed', '0', 2],
      );
      console.log(
        'synthetic',
        stalled.db_state,
        stalled.service_state,
        stalled.clean_samples,
        stalled.pending_posts,
      );
      await pool.query(
        "update inbox set suppressed_at='2001-01-02 UTC' where attempts=5;update inbox set sent='2001-01-02 UTC' where attempts=0",
      );
      const resolved = await report(pool, 1440);
      assert.deepEqual([resolved.service_state, resolved.pending_posts], ['unconfirmed', 0]);
      await sample(pool, 1441, 1441);
      const recovered = await report(pool, 1441);
      assert.deepEqual(
        [recovered.service_state, recovered.clean_samples, recovered.clean_seconds],
        ['collecting', '1', '0'],
      );
    }),
);

test(
  '재처리 기한, 정체 경계와 의도적 억제를 현재 조회와 표본에서 동일하게 계산한다',
  { skip: !available },
  () =>
    observe(async ({ pool }) => {
      const db = await pool.connect();
      try {
        for (const [attempts, seconds, expected] of [
          [5, -1, 0],
          [5, 0, 1],
          [4, 0, 0],
          [0, 89.999, 0],
          [0, 90, 1],
          [1, 91, 1],
          [null, 0, 1],
          [0, null, 1],
        ]) {
          await db.query('begin');
          try {
            await db.query(
              `insert into inbox(attempts,next_try) values($1,'2001-01-01 UTC'::timestamptz-$2*interval '1 second')`,
              [attempts, seconds],
            );
            await db.query(
              `insert into inbox(attempts,next_try,sent,suppressed_at) values
                 (5,'2000-12-31 UTC',now(),null),(5,'2000-12-31 UTC',null,now())`,
            );
            await sample(db, 0, 0);
            const r = await report(db, 0);
            const {
              rows: [s],
            } = await db.query('select posts from lab60.sample');
            assert.deepEqual(
              [r.pending_posts, s.posts],
              [expected, expected],
              JSON.stringify([attempts, seconds]),
            );
          } finally {
            await db.query('rollback');
          }
        }
      } finally {
        db.release();
      }
    }),
);
