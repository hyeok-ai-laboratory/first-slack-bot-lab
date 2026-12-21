import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cluster, available } from '../experiments/8/cluster.mjs';

const sql = readFileSync(new URL('../experiments/173/window.sql', import.meta.url), 'utf8');
const first = 'a'.repeat(64),
  other = 'b'.repeat(64);

// The integration run uses the pinned receiver. This synthetic clock supplies
// just the service view inputs, without requiring any unmerged Git refs in CI.
test(
  '합성 서비스 구간에 같은 비용 계획이 연속으로 확인된 시간만 포함한다',
  { skip: !available },
  () =>
    cluster(async ({ pool }) => {
      await pool.query(`create table bot_sample(seq bigint primary key,observed timestamptz not null,boot timestamptz not null);
 create view bot_window as select observed as latest from bot_sample order by seq desc limit 1;
 create table joint_observation(scope text,run_samples bigint,scheduled_at timestamptz,receiver text,outcome text,timely boolean,overlap_seconds bigint,sampled_24h boolean);
 insert into joint_observation values ('lab',1441,'2030-01-02 UTC','sampled_24h','ready',true,86400,true);
 create function record_bot_sample() returns boolean language sql as $$ select false $$;`);
      await pool.query(sql);
      await pool.query(
        `insert into bot_sample select n,'2030-01-01 UTC'::timestamptz+n*interval '1 minute','2029-12-31 UTC',$1 from generate_series(0,1440) n`,
        [first],
      );
      const read = async (digest) => {
        const {
          rows: [r],
        } = await pool.query(
          'select cost_samples::int,common_seconds::int,sampled_24h from cost_observation($1)',
          [digest],
        );
        return [r.cost_samples, r.common_seconds, r.sampled_24h];
      };
      assert.deepEqual(await read(first), [1441, 86400, true]);
      assert.deepEqual(await read(other), [0, 0, false]);
      assert.deepEqual(await read(null), [0, 0, false]);
      await pool.query('select record_cost_sample(null)');
      assert.deepEqual(await read(first), [1441, 86400, true]);
      const db = await pool.connect();
      try {
        for (const [change, expected] of [
          ['update bot_sample set cost_plan=null where seq=720', [720, 43140, false]],
          ["update bot_sample set cost_plan=repeat('b',64) where seq=720", [720, 43140, false]],
          ["update bot_sample set boot='2030-01-01 UTC' where seq>=720", [721, 43200, false]],
          ['delete from bot_sample where seq=720', [720, 43140, false]],
          [
            "update bot_sample set observed=observed+interval '31 seconds' where seq=720",
            [721, 43169, false],
          ],
          [
            "update bot_sample set observed=observed-interval '1 millisecond' where seq=1440",
            [1, 0, false],
          ],
          [
            "update joint_observation set scheduled_at=scheduled_at-interval '1 millisecond'",
            [1441, 86399, false],
          ],
          ['update joint_observation set sampled_24h=false', [1441, 86400, false]],
          ['update joint_observation set timely=false,sampled_24h=false', [1441, 0, false]],
          ['update bot_sample set cost_plan=null where seq=1440', [0, 0, false]],
        ]) {
          await db.query('begin');
          await db.query(change);
          const {
            rows: [r],
          } = await db.query(
            'select cost_samples::int,common_seconds::int,sampled_24h from cost_observation($1)',
            [first],
          );
          assert.deepEqual([r.cost_samples, r.common_seconds, r.sampled_24h], expected, change);
          await db.query('rollback');
        }
      } finally {
        db.release(true);
      }
    }),
);
