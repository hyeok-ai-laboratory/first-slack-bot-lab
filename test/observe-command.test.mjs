import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { query, report } from '../team/write-command.mjs';
import { available, cluster } from '../experiments/8/cluster.mjs';

test('관찰 명령에는 번호만 허용하고 상태 외의 출력을 거절한다', () => {
  for (const bad of [
    'observe',
    'observe 0',
    'observe 01',
    'observe -1',
    'observe 1; resume 1',
    'observe 1\n',
    'observe 1 other',
    'observe 1234567890123456789',
  ])
    assert.throws(() => query(bad));
  const result = '1 sampled_24h ready true 1441 86400 true';
  for (const bad of [
    '',
    'enabled 1',
    result + '\nprivate',
    result + ' 1',
    result.replace('ready', 'unknown-data'),
    result.replace('86400', '86399'),
    result.replace('1441', '1440'),
    result.replace('true', 'false'),
    result.replace('ready', 'reading'),
    result.replace('1441', '-1'),
  ])
    assert.throws(() => report(bad, 'observe 1'));
  assert.throws(() => report(result, 'observe 2'));
  assert.throws(() => report(result, 'status'));
  assert.equal(report('conflict', 'observe 1').code, 3);
});
test(
  '지정 버전의 범위만 읽고 연결이나 공통 표본이 부족하면 24시간을 인정하지 않는다',
  { skip: !available },
  () =>
    cluster(
      async ({ pool }) => {
        await pool.query(
          readFileSync(new URL('../team/write-control.sql', import.meta.url), 'utf8'),
        );
        const read = async (command) => {
          const db = await pool.connect();
          try {
            await db.query('begin read only');
            const result = await db.query(query(command));
            const line = result.rows.map((row) => Object.values(row)[0]).join('\n');
            return report(line, command);
          } finally {
            await db.query('rollback');
            db.release();
          }
        };
        await assert.rejects(read('observe 1'));
        await pool.query("select bind_approval_scope('private-a')");
        await assert.rejects(read('observe 1'));
        await pool.query(`
 create or replace view bot_now as select '2001-01-02 UTC'::timestamptz as observed,
 '2001-01-01 UTC'::timestamptz as boot,1::bigint as generation,'connected'::text as link,0::bigint as posts,0::bigint as writes;
 insert into bot_sample(observed,boot,generation,link,posts,writes)
 select boot+n*interval '1 minute',boot,generation,link,posts,writes from bot_now cross join generate_series(0,1440)n order by n;
 insert into note_sync(scope,checked,outcome,scheduled_result,scheduled_at,run_since,run_samples)
 select scope,now(),'ready','ready','2001-01-02 UTC'::timestamptz-d,'2001-01-01 UTC'::timestamptz-d,1441
 from (values ('private-a',interval '0 seconds'),('private-b',interval '15 seconds')) as v(scope,d)`);
        const full = await read('observe 1');
        assert.equal(full.code, 0);
        assert.equal(
          full.line,
          'window_met revision=1 receiver=sampled_24h collection=ready timely=true samples=1441 overlap_seconds=86400',
        );
        await pool.query("select bind_approval_scope('private-b')");
        assert.deepEqual(await read('observe 1'), { code: 3, line: 'conflict' });
        const early = await read('observe 2');
        assert.equal(early.code, 4);
        assert.match(early.line, /^window_pending .*overlap_seconds=86385$/);
        assert.doesNotMatch(early.line, /private/);
        await pool.query("select bind_approval_scope('private-c')");
        await assert.rejects(read('observe 3'));
        await pool.query(
          "insert into note_sync(scope,checked,outcome) values('private-c',now(),'unavailable')",
        );
        assert.match(
          (await read('observe 3')).line,
          /collection=unavailable timely=false samples=0 overlap_seconds=0$/,
        );
        await pool.query(
          "select bind_approval_scope('private-a');update bot_sample set writes=1 where seq=1441",
        );
        assert.match(
          (await read('observe 4')).line,
          /^window_pending revision=4 receiver=unconfirmed/,
        );
        await pool.query('alter table inbox disable trigger guard_approval');
        await assert.rejects(read('observe 4'));
      },
      new URL('../team/schema.sql', import.meta.url),
    ),
);
