import test from 'node:test';
import assert from 'node:assert/strict';
import { available, cluster } from '../experiments/8/cluster.mjs';
import flow from '../workflows/observation.json' with { type: 'json' };

const schema = new URL('../experiments/26/observe.sql', import.meta.url);
const check = async (pool, seconds = 86400) => {
  const {
    rows: [row],
  } = await pool.query(
    `select * from lab26.report(
    '2001-01-01 UTC'::timestamptz + $1 * interval '1 second','2001-01-01 UTC')`,
    [seconds],
  );
  return row.state;
};
const series = `insert into lab26.pulse(observed,boot)
select timestamptz '2001-01-01 UTC'+n*interval '1 minute', '2001-01-01 UTC'
from generate_series(0,1440) n`;

test(
  '시작과 끝 사이 24시간만으로는 부족하며 최신 관찰도 필요하다',
  { skip: !available },
  async () => {
    await cluster(async ({ pool }) => {
      await pool.query(series + ' where n in (0,1440) order by n');
      assert.equal(await check(pool), 'collecting');
      await pool.query('truncate lab26.pulse;' + series + ' order by n');
      assert.equal(await check(pool), 'coverage_24h');
      assert.equal(await check(pool, 86490), 'coverage_24h');
      assert.equal(await check(pool, 86490.001), 'stale');
      assert.equal(await check(pool, 86399), 'clock_error');
      await pool.query("delete from lab26.pulse where observed='2001-01-01 12:00 UTC'");
      assert.equal(await check(pool), 'collecting');
    }, schema);
  },
);
test('90초 초과, 역행, 재시작과 중복 관측을 구분한다', { skip: !available }, async () => {
  await cluster(async ({ pool }) => {
    await pool.query(series + ' order by n');
    await pool.query(
      "update lab26.pulse set observed=observed+interval '30 seconds' where seq=721",
    );
    assert.equal(await check(pool), 'coverage_24h');
    await pool.query(
      "update lab26.pulse set observed=observed+interval '1 millisecond' where seq=721",
    );
    assert.equal(await check(pool), 'collecting');
    await pool.query(
      "update lab26.pulse set observed=observed-interval '30.001 seconds' where seq=721",
    );
    await pool.query("update lab26.pulse set boot='2000-12-31 UTC' where seq<=720");
    assert.equal(await check(pool), 'collecting');
    await pool.query("update lab26.pulse set boot='2001-01-01 UTC'");
    assert.equal(await check(pool), 'coverage_24h');
    await pool.query(
      "insert into lab26.pulse(observed,boot) values ('2001-01-01 23:59 UTC','2001-01-01 UTC')",
    );
    assert.equal(await check(pool), 'collecting');
    await pool.query(`truncate lab26.pulse;
   insert into lab26.pulse(observed,boot)
   select timestamptz '2001-01-01 UTC'+n*interval '90 seconds','2001-01-01 UTC'
   from generate_series(0,960) n cross join generate_series(1,2) i order by n`);
    assert.equal(await check(pool), 'collecting');
  }, schema);
});
test(
  '동시 실행 6건은 한 번만 저장하고 실제 DB 재기동 후 새 구간을 연다',
  { skip: !available },
  async () => {
    await cluster(async ({ pool, restart }) => {
      const calls = await Promise.all(
        Array.from({ length: 6 }, () => pool.query('select lab26.tick() as recorded')),
      );
      assert.equal(calls.filter((r) => r.rows[0].recorded).length, 1);
      const next = await restart();
      const status = async () =>
        (await next.query('select state,samples::int from lab26.current_report()')).rows[0];
      assert.deepEqual(await status(), { state: 'restarted', samples: 1 });
      await next.query('select lab26.tick()');
      assert.deepEqual(await status(), { state: 'collecting', samples: 1 });
      assert.equal((await next.query('select * from lab26.pulse')).rowCount, 2);
    }, schema);
  },
);
test(
  '수동 확인은 쓰지 않고 워크플로는 임의 시각으로 보고하거나 기록하지 못한다',
  { skip: !available },
  async () => {
    await cluster(async ({ pool }) => {
      const client = await pool.connect();
      try {
        await client.query('set role workflow');
        const query = (id) => client.query(flow.nodes.find((n) => n.id === id).parameters.query);
        assert.equal((await query('read')).rows[0].state, 'empty');
        assert.equal((await query('tick')).rows[0].recorded, true);
        assert.equal((await query('read')).rows[0].samples, 1);
        for (const sql of [
          'select * from lab26.report(now(),now())',
          'insert into lab26.pulse values(default,now(),now())',
          'delete from lab26.pulse',
          'select * from lab26.streak',
        ])
          await assert.rejects(client.query(sql), { code: '42501' });
      } finally {
        client.release(true);
      }
    }, schema);
  },
);
