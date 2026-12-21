import assert from 'node:assert/strict';
import test from 'node:test';
import { available } from '../experiments/8/cluster.mjs';
import { allow, advance, claim } from '../experiments/34/setup.mjs';
import { briefing } from '../experiments/36/briefing.mjs';
import { importFlow } from '../experiments/support/n8n.mjs';

test('허용하지 않은 역할은 n8n 임시 연결을 만들기 전에 거절한다', async () => {
  for (const role of ['lab8', 'public', 'workflow;', '']) {
    await assert.rejects(importFlow({}, {}, 'Lab116', role), { code: 'ERR_ASSERTION' });
  }
});

test(
  '재기동 이후에도 브리핑과 재시도 역할이 다른 워크플로의 권한을 얻지 않는다',
  { skip: !available },
  () =>
    briefing(async (lab) => {
      await lab.pool.query(allow);
      await lab.pool.query(claim);
      await lab.pool.query('select lab34.finish(1,429,60)');
      const pool = await lab.restart();
      await pool.query(advance);
      const read = await pool.connect();
      const retry = await pool.connect();
      try {
        await read.query('set role workflow');
        await retry.query('set role retry_worker');
        const model = async () =>
          (await read.query('select model from lab36.briefing')).rows[0].model;
        assert.equal(await model(), 'waiting');
        await assert.rejects(retry.query('select * from lab36.briefing'), { code: '42501' });
        await assert.rejects(retry.query(allow), { code: '42501' });
        assert.equal((await retry.query(claim)).rowCount, 0);
        await pool.query(allow);
        await assert.rejects(read.query(claim), { code: '42501' });
        assert.deepEqual((await retry.query(claim)).rows, [{ ticket: 2 }]);
        assert.equal(await model(), 'in_flight');
        await retry.query('select lab34.finish(2,200,0)');
        assert.equal(await model(), 'done');
        assert.equal((await retry.query(claim)).rowCount, 0);
      } finally {
        read.release(true);
        retry.release(true);
      }
    }),
);
