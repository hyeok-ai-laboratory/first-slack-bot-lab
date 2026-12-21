import assert from 'node:assert/strict';
import test from 'node:test';
import { cluster, available } from '../experiments/8/cluster.mjs';
import { adapt, closeClaim, inject } from '../experiments/172/install.mjs';

test('가상 수신기와 발송 위치가 유일하게 확인돼야 장애를 주입한다', () => {
  const route = 'const route=new URL(url).pathname;';
  const api = 'const mock = true; // http://127.0.0.1:8080/\n' + route;
  assert.throws(() => adapt(api.replace('true', 'false'), '', false));
  assert.throws(() => adapt(api.replace('127.0.0.1', 'localhost'), '', false));
  assert.throws(() => adapt(api + route, '', false));
  assert.throws(() => adapt(api, '', true));
  assert.throws(() => inject('posts.push(body);posts.push(body);'));
});

test(
  '선점 시각 또는 범위 변경과 기존 수신 증거는 정리 대상에서 제외한다',
  { skip: !available },
  () =>
    cluster(async ({ pool }) => {
      await pool.query(`create table inbox(id text,scope text,sending timestamptz,sent timestamptz,receipt_verified boolean default false,response_ts text,suppressed_at timestamptz,legacy_hold boolean default false);
 insert into inbox(id,scope,sending) values ('a','s','2030-01-01 00:00:00.000001+00');`);
      const time = (await pool.query('select sending::text as t from inbox')).rows[0].t;
      const run = async (scope = 's', stamp = time) =>
        (await pool.query(closeClaim, ['a', scope, stamp])).rowCount;
      assert.equal(await run('other'), 0);
      assert.equal(await run('s', '2030-01-01 00:00:00+00'), 0);
      const db = await pool.connect();
      try {
        for (const column of [
          'sent=now()',
          'receipt_verified=true',
          "response_ts='1'",
          'suppressed_at=now()',
          'legacy_hold=true',
          'sending=null',
        ]) {
          await db.query('begin');
          await db.query('update inbox set ' + column);
          assert.equal((await db.query(closeClaim, ['a', 's', time])).rowCount, 0);
          await db.query('rollback');
        }
      } finally {
        db.release(true);
      }
      assert.equal(await run(), 1);
      assert.equal(await run(), 0);
      assert.equal(
        (
          await pool.query(
            'select 1 from inbox where sending is null and suppressed_at is not null',
          )
        ).rowCount,
        1,
      );
    }),
);
