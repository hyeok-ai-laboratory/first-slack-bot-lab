import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { available } from '../experiments/8/cluster.mjs';
import { controlled } from '../experiments/32/setup.mjs';

const ddl = readFileSync(new URL('../experiments/117/pause.sql', import.meta.url), 'utf8');
const add = `insert into public.inbox(id,intent,event_ts) values ($1,'approve',extract(epoch from clock_timestamp())::text) returning reply`;
const change = 'select lab32.change($1,$2)::int as rev';
const read = 'select id,reply is not null as stopped from public.inbox order by id';

async function waitForBlock(pool, holder, admin) {
  for (let i = 0; i < 100; i++) {
    const { rows } = await pool.query('select $1=any(pg_blocking_pids($2)) as blocked', [
      holder.processID,
      admin.processID,
    ]);
    if (rows[0].blocked) return;
    await delay(10);
  }
  assert.fail('expected a lock wait');
}

function scenario(name, run) {
  test(name, { skip: !available }, () =>
    controlled(async ({ pool }) => {
      await pool.query(`create table public.inbox(id text primary key,intent text not null,event_ts text,
      reply text,sent timestamptz,sending timestamptz,receipt_verified boolean not null default false,
      response_ts text,legacy_hold boolean not null default false,suppressed_at timestamptz)`);
      await run(pool);
    }),
  );
}

scenario('설치 전 승인과 지연 승인만 차단하며 기존 회신과 조회를 보존한다', async (pool) => {
  await pool.query(`insert into public.inbox(id,intent,reply) values
  ('a','approve',null),('b','result',null),('c','approve','verified');
  insert into public.inbox(id,intent,sending) values ('d','approve',now());
  insert into public.inbox(id,intent,legacy_hold) values ('e','approve',true)`);
  await pool.query(ddl);
  assert.deepEqual(
    (await pool.query(read)).rows.map((r) => r.stopped),
    [true, false, true, false, false],
  );
  assert.equal(
    (await pool.query("select reply from public.inbox where id='c'")).rows[0].reply,
    'verified',
  );
  assert.match((await pool.query(add, ['paused'])).rows[0].reply, /승인 중지/);
  await pool.query(change, [1, false]);
  for (const ts of [null, 'no', '1700000000.123456', '9999999999.999999']) {
    const r = await pool.query(
      "insert into public.inbox(id,intent,event_ts) values ($1,'approve',$2) returning reply",
      ['bad' + ts, ts],
    );
    assert.match(r.rows[0].reply, /승인 중지/);
  }
  assert.equal((await pool.query(add, ['fresh'])).rows[0].reply, null);
  assert.equal((await pool.query(change, [1, true])).rows[0].rev, null);
  assert.equal(
    (await pool.query("select reply from public.inbox where id='fresh'")).rows[0].reply,
    null,
  );
  await pool.query(change, [2, true]);
  await pool.query(change, [3, false]);
  assert.match(
    (await pool.query("select reply from public.inbox where id='fresh'")).rows[0].reply,
    /승인 중지/,
  );
});

scenario(
  '처리 중 잠금과 커밋 전 수신을 기다리고 중지된 미처리 승인을 재개하지 않는다',
  async (pool) => {
    await pool.query(ddl);
    await pool.query(change, [1, false]);
    const admin = await pool.connect();
    const actor = await pool.connect();
    try {
      await admin.query("set role operator32; set statement_timeout='5s'");
      await assert.rejects(admin.query('select * from public.inbox'), { code: '42501' });
      await assert.rejects(admin.query('select lab32.stop_pending()'), { code: '42501' });
      await admin.query('begin isolation level repeatable read');
      await assert.rejects(admin.query(change, [2, true]), { code: '25000' });
      await admin.query('rollback');
      for (const [index, sql] of ['select pg_advisory_xact_lock(203006)', add].entries()) {
        await actor.query('begin');
        await actor.query(sql, index ? ['pending'] : []);
        const pending = admin.query(change, [2 + index * 2, true]);
        try {
          await waitForBlock(pool, actor, admin);
        } finally {
          await actor.query('commit');
          assert.equal((await pending).rows[0].rev, 3 + index * 2);
        }
        await admin.query(change, [3 + index * 2, false]);
      }
      assert.deepEqual((await pool.query(read)).rows, [{ id: 'pending', stopped: true }]);
    } finally {
      actor.release(true);
      admin.release(true);
    }
  },
);

scenario(
  '재개가 잠금을 기다리는 동안 생성된 승인은 나중에 도착해도 실행하지 않는다',
  async (pool) => {
    await pool.query(ddl);
    const holder = await pool.connect();
    const admin = await pool.connect();
    let ts;
    try {
      await holder.query('begin');
      await holder.query(add, ['during-pause']);
      await admin.query("set role operator32;set statement_timeout='5s'");
      const resume = admin.query(change, [1, false]);
      try {
        await waitForBlock(pool, holder, admin);
        ts = (await pool.query('select extract(epoch from clock_timestamp())::text as ts')).rows[0]
          .ts;
      } finally {
        await holder.query('commit');
        assert.equal((await resume).rows[0].rev, 2);
      }
    } finally {
      holder.release(true);
      admin.release(true);
    }
    const delayed = await pool.query(
      "insert into public.inbox(id,intent,event_ts) values ('late','approve',$1) returning reply",
      [ts],
    );
    assert.match(delayed.rows[0].reply, /승인 중지/);
    assert.equal((await pool.query(add, ['after'])).rows[0].reply, null);
  },
);

scenario(
  '재설치는 이전 전환 시각과 유효한 대기 승인을 보존하고 설치 실패를 롤백한다',
  async (pool) => {
    const db = await pool.connect();
    const state = async () =>
      (await db.query('select paused,revision,changed_at::text from lab32.control')).rows;
    try {
      await db.query(change, [1, false]);
      await db.query(add, ['old']);
      await db.query(ddl);
      assert.match(
        (await db.query("select reply from public.inbox where id='old'")).rows[0].reply,
        /승인 중지/,
      );
      const enabled = await state();
      assert.equal((await db.query(add, ['fresh'])).rows[0].reply, null);
      await db.query(ddl);
      assert.deepEqual(await state(), enabled);
      assert.equal(
        (await db.query("select reply from public.inbox where id='fresh'")).rows[0].reply,
        null,
      );
      await db.query(change, [2, true]);
      const paused = await state();
      await db.query(ddl);
      assert.deepEqual(await state(), paused);
      await assert.rejects(db.query(ddl.replace('commit;', 'select 1/0; commit;')), {
        code: '22012',
      });
      await db.query('rollback');
      assert.deepEqual(await state(), paused);
      assert.match((await db.query(add, ['blocked'])).rows[0].reply, /승인 중지/);
      assert.equal((await db.query(change, [3, false])).rows[0].rev, 4);
      assert.equal((await db.query(add, ['new'])).rows[0].reply, null);
    } finally {
      db.release(true);
    }
  },
);
