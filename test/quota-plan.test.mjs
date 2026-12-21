import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { available } from '../experiments/8/cluster.mjs';
import { briefing } from '../experiments/36/briefing.mjs';
import { claim, allow } from '../experiments/34/setup.mjs';
import { plan } from '../experiments/170/check.mjs';
import { publish } from '../experiments/191/plan.mjs';

const guard = readFileSync(new URL('../experiments/191/guard.sql', import.meta.url), 'utf8');
const free = () => JSON.stringify({ ...plan(Date.now()), llm: 'free-only' });

test(
  '재시도 역할은 비용 자료와 무료 허용을 만들 수 없고 중복 요청은 한 건만 가져간다',
  { skip: !available },
  () =>
    briefing(async ({ pool }) => {
      await pool.query(allow);
      await pool.query(guard);
      assert.equal((await pool.query(claim)).rowCount, 0);
      const raw = free();
      assert(await publish(pool, raw));
      assert.equal((await pool.query(claim)).rowCount, 0);
      assert(await publish(pool, raw, true));
      const read = await pool.connect(),
        retry = await pool.connect();
      try {
        await read.query('set role workflow');
        await retry.query('set role retry_worker');
        await assert.rejects(read.query(claim), { code: '42501' });
        await assert.rejects(retry.query(allow), { code: '42501' });
        await assert.rejects(retry.query('select journal from lab34.job'), { code: '42501' });
        assert.equal(
          (await read.query('select model from lab36.briefing')).rows[0].model,
          'waiting',
        );
        const results = await Promise.all([retry.query(claim), pool.query(claim)]);
        assert.deepEqual(
          results.flatMap((x) => x.rows),
          [{ ticket: 1 }],
        );
      } finally {
        read.release(true);
        retry.release(true);
      }
    }),
);

test('운영 종료, 허용 만료와 비용 이탈 이후에 발급을 차단한다', { skip: !available }, () =>
  briefing(async ({ pool }) => {
    await pool.query(guard);
    const raw = free();
    for (const column of ['model_stop', 'allowance_stop']) {
      assert(await publish(pool, raw, true));
      await pool.query('update lab34.job set ' + column + '=clock_timestamp()');
      assert.equal((await pool.query(claim)).rowCount, 0);
    }
    assert(await publish(pool, raw, true));
    assert.equal(await publish(pool, ''), false);
    assert.equal(await publish(pool, raw, true), false);
    assert.equal((await pool.query(claim)).rowCount, 0);
    assert.equal(
      (await pool.query('select free_until,allowance_stop,model_stop from lab34.job')).rows.every(
        (r) => Object.values(r).every((v) => v === null),
      ),
      true,
    );
  }),
);
test(
  '시나리오 시각이 사라져도 비용 중단을 기록하고 시각 복원으로 권한이 살아나지 않는다',
  { skip: !available },
  () =>
    briefing(async ({ pool }) => {
      await pool.query(guard);
      const raw = free();
      assert(await publish(pool, raw, true));
      await pool.query(
        'create table lab14.saved as table lab14.scenario;delete from lab14.scenario',
      );
      assert.equal(await publish(pool, ''), false);
      await pool.query('insert into lab14.scenario select * from lab14.saved');
      assert.equal((await pool.query(claim)).rowCount, 0);
      assert.equal(await publish(pool, raw, true), false);
    }),
);
