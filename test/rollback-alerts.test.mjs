import assert from 'node:assert/strict';
import test from 'node:test';
import { cluster, available } from '../experiments/8/cluster.mjs';
import { empty } from '../experiments/206/cursor.mjs';
import { check } from '../experiments/231/check.mjs';
const scope = 'old';
const none = { status: 'none-observed', active: 0, queued: 0, pending: 0, review: 0, uncertain: 0 };
function scenario(name, work) {
  test(name, { skip: !available }, () =>
    cluster(async ({ pool }) => {
      await pool.query(`create table reservations(scope text,actor text,id int,rev int,active boolean,queued boolean,audience text);
 create table inbox(scope text,actor text,intent text,command jsonb,reply text,sent timestamptz,sending timestamptz,suppressed_at timestamptz,legacy_hold boolean);
 insert into reservations values ('old','U1',1,1,true,false,'channel'),('other','U2',2,1,true,false,'personal');`);
      const add = async (intent, command) =>
        pool.query(
          "insert into inbox(scope,actor,intent,command,legacy_hold) values('old','U1',$1,$2,false)",
          [intent, command],
        );
      await work(pool, add);
    }, empty),
  );
}
scenario('복구 범위 외의 개인 예약과 해당 범위의 채널 예약을 구별한다', async (db) => {
  assert.deepEqual(await check(db, scope), none);
  assert.deepEqual(await check(db, 'other'), { ...none, status: 'blocked', active: 1 });
  assert.deepEqual(await check(db, 'absent'), { status: 'empty' });
  assert.deepEqual(await check(db, ' '), { status: 'unknown' });
});
scenario('취소된 이전 버전과 대기 중인 개인 알림을 구별한다', async (db, add) => {
  await db.query("update reservations set active=false,queued=true,audience='personal' where id=1");
  await add('notify', { id: 1, rev: 1, audience: 'personal' });
  assert.deepEqual(await check(db, scope), { ...none, status: 'blocked', queued: 1 });
  await db.query('update reservations set rev=rev+1 where id=1');
  assert.deepEqual(await check(db, scope), none);
});
scenario('발송 미확인과 접수 및 억제 상태를 중복 집계하지 않는다', async (db, add) => {
  await db.query("update reservations set active=false,queued=true,audience='personal' where id=1");
  await add('notify', { id: 1, rev: 1, audience: 'personal' });
  await db.query('update inbox set suppressed_at=now()');
  assert.deepEqual(await check(db, scope), none);
  await db.query('update inbox set suppressed_at=null,legacy_hold=true');
  assert.deepEqual(await check(db, scope), none);
  await db.query('update inbox set legacy_hold=false,sending=now()');
  assert.deepEqual(await check(db, scope), { ...none, status: 'blocked', uncertain: 1 });
  await db.query('update inbox set sent=now()');
  assert.deepEqual(await check(db, scope), none);
});
scenario('미처리 개인 등록 및 변경 명령을 포함하되 처리된 답변은 제외한다', async (db, add) => {
  for (const action of ['create', 'move', 'cancel', 'list'])
    await add('schedule', { action, audience: 'personal' });
  assert.deepEqual(await check(db, scope), { ...none, status: 'blocked', pending: 2 });
  await db.query("update inbox set reply='ok'");
  assert.deepEqual(await check(db, scope), none);
});
scenario('명령의 수신처가 다르거나 누락되면 검토 대상으로 남긴다', async (db, add) => {
  await db.query('update reservations set queued=true where id=1');
  await add('notify', { id: 1, rev: 1, audience: 'personal' });
  await add('schedule', { action: 'create' });
  assert.deepEqual(await check(db, scope), { ...none, status: 'blocked', queued: 1, review: 2 });
});
scenario('형식 오류와 스키마 누락은 정상으로 보고하지 않는다', async (db, add) => {
  await add('notify', { id: 'bad', rev: 1, audience: 'personal' });
  assert.deepEqual(await check(db, scope), { status: 'unknown' });
  await db.query('drop table reservations');
  assert.deepEqual(await check(db, scope), { status: 'unknown' });
});
scenario('조회 역할이 예약을 읽지 못하면 빈 범위나 미관측으로 판정하지 않는다', async (db) => {
  await db.query('create role limited; grant select on inbox to limited');
  const c = await db.connect();
  await c.query('set role limited');
  assert.deepEqual(await check({ connect: async () => c }, scope), { status: 'unknown' });
});
