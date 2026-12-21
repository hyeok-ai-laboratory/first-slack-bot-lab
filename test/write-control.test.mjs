import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setTimeout as wait } from 'node:timers/promises';
import { available, cluster } from '../experiments/8/cluster.mjs';
import { query, report } from '../team/write-command.mjs';
const install = readFileSync(new URL('../team/write-control.sql', import.meta.url), 'utf8');
const schema = new URL('../team/schema.sql', import.meta.url);
const status = async (db, cmd = 'status') =>
  (await db.query(query(cmd))).rows.map((r) => Object.values(r)[0]);
async function approval(db, id) {
  const r = await db.query(
    `insert into inbox(id,actor,scope,thread,intent,event_ts)
 values($1,'lab','test','t','approve',extract(epoch from clock_timestamp())::text) returning reply`,
    [id],
  );
  return r.rows[0].reply;
}
test('허용 명령과 상태 출력만 받아들인다', () => {
  for (const bad of [
    '',
    'resume',
    'pause 00',
    'Resume 1',
    'resume -1',
    'resume 1; status',
    'pause 1\nstatus',
    'pause 11111111111111111111',
    'status --help',
  ])
    assert.throws(() => query(bad));
  for (const bad of ['', 'enabled 2\nconflict', 'unknown', 'paused 0', 'debug\nenabled 3'])
    assert.throws(() => report(bad));
  assert.deepEqual(report('conflict\n'), { code: 3, line: 'conflict' });
  assert.deepEqual(report('enabled 2\n'), { code: 0, line: 'enabled 2' });
});
test('최초 중지, 동시 전환, 재설치와 지연 승인, 과거 버전 거절', { skip: !available }, () =>
  cluster(async ({ pool, restart }) => {
    await approval(pool, 'before');
    await pool.query(install);
    await pool.query("select public.bind_approval_scope('test')");
    assert.deepEqual(await status(pool), ['paused 1']);
    assert.match(
      (await pool.query("select reply from inbox where id='before'")).rows[0].reply,
      /중단/,
    );
    assert.match(await approval(pool, 'paused'), /승인 중지/);
    const responses = await Promise.all(Array.from({ length: 6 }, () => status(pool, 'resume 1')));
    assert.equal(responses.flat().filter((r) => r === 'enabled 2').length, 1);
    assert.equal(responses.flat().filter((r) => r === 'conflict').length, 5);
    assert.equal(await approval(pool, 'fresh'), null);
    await pool.query(install);
    await pool.query("select public.bind_approval_scope('test')");
    assert.deepEqual(await status(pool), ['enabled 2']);
    assert.equal(
      (await pool.query("select reply from inbox where id='fresh'")).rows[0].reply,
      null,
    );
    assert.deepEqual(await status(pool, 'pause 2'), ['paused 3']);
    const db = await restart();
    await db.query(install);
    await db.query("select public.bind_approval_scope('test')");
    assert.deepEqual(await status(db, 'resume 1'), ['conflict']);
    assert.deepEqual(await status(db), ['paused 3']);
    assert.deepEqual(await status(db, 'resume 3'), ['enabled 4']);
    assert.match(
      (await db.query("select reply from inbox where id='fresh'")).rows[0].reply,
      /중단/,
    );
    assert.equal(await approval(db, 'latest'), null);
    await db.query('alter table inbox disable trigger guard_approval');
    assert.deepEqual(await status(db), []);
    assert.deepEqual(await status(db, 'pause 4'), ['paused 5']);
    await assert.rejects(status(db, 'resume 5'), /guard unavailable/);
    await db.query(install);
    await db.query("select public.bind_approval_scope('test')");
    assert.deepEqual(await status(db), ['paused 5']);
  }, schema),
);
test(
  '검토 잠금 시간 초과는 중지 성공이 아니며 재개 대기 구간의 명령도 거절한다',
  { skip: !available },
  () =>
    cluster(async ({ pool }) => {
      await pool.query(install);
      await pool.query("select public.bind_approval_scope('test')");
      await status(pool, 'resume 1');
      const holder = await pool.connect(),
        admin = await pool.connect();
      try {
        await holder.query('begin;select pg_advisory_xact_lock(203006)');
        await admin.query("set statement_timeout='200ms'");
        await assert.rejects(status(admin, 'pause 2'), { code: '57014' });
        await holder.query('commit');
        assert.deepEqual(await status(admin), ['enabled 2']);
        await admin.query("set statement_timeout='5s'");
        await status(admin, 'pause 2');
        await holder.query('begin');
        await approval(holder, 'blocked');
        const resume = status(admin, 'resume 3');
        let at;
        try {
          for (let n = 0; n < 120; n++) {
            const {
              rows: [row],
            } = await pool.query(
              'select $1=any(pg_blocking_pids($2)) as waiting,extract(epoch from clock_timestamp())::text as ts',
              [holder.processID, admin.processID],
            );
            if (row.waiting) {
              at = row.ts;
              break;
            }
            await wait(10);
          }
          assert.ok(at);
        } finally {
          await holder.query('commit');
          assert.deepEqual(await resume, ['enabled 4']);
        }
        const r = await pool.query(
          "insert into inbox(id,actor,scope,thread,intent,event_ts) values('delay','lab','test','t','approve',$1) returning reply",
          [at],
        );
        assert.match(r.rows[0].reply, /승인 중지/);
        assert.equal(await approval(pool, 'after'), null);
      } finally {
        holder.release(true);
        admin.release(true);
      }
    }, schema),
);

test(
  '대상 변경과 복귀는 새 중지 번호를 발급하고 이전 범위에서 들어온 승인을 거절한다',
  { skip: !available },
  () =>
    cluster(async ({ pool }) => {
      await pool.query(install);
      assert.deepEqual(await status(pool), []);
      await pool.query("select public.bind_approval_scope('test')");
      await status(pool, 'resume 1');
      assert.equal(await approval(pool, 'fresh'), null);
      await pool.query("select public.bind_approval_scope('other')");
      assert.deepEqual(await status(pool), ['paused 3']);
      assert.deepEqual(await status(pool, 'resume 1'), ['conflict']);
      assert.deepEqual(await status(pool, 'resume 3'), ['enabled 4']);
      assert.match(await approval(pool, 'old'), /승인 중지/);
      await pool.query("select public.bind_approval_scope('test')");
      assert.deepEqual(await status(pool), ['paused 5']);
      assert.match(
        (await pool.query("select reply from inbox where id='fresh'")).rows[0].reply,
        /중단/,
      );
    }, schema),
);
