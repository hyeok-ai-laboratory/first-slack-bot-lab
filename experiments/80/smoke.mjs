import assert from 'node:assert/strict';
import { cluster } from '../8/cluster.mjs';
import { local } from '../64/local.mjs';
import { mentions, until } from '../74/events.mjs';

await cluster(
  async (lab) => {
    const { pool } = lab;
    const { worker, fixture, control } = await local(lab, 'tasks');
    const stopFixture = fixture();
    let stop;
    try {
      stop = worker();
      await until(
        'receiver',
        async () =>
          (await pool.query('select 1 from socket_health where connected')).rowCount === 1,
        95000,
      );
      const ask = mentions(pool, control);
      await ask('업무 브리핑', /등록된 업무가 없습니다/);
      const root = await ask('업무 등록 가상점검', /신규 → 대기/);
      await ask('승인', /반영 여부 미확인/, root, true);
      await control({ fault: null });
      await ask('업무 브리핑', /^미확인 · 처리 중/);
      await ask('결과', /재조회 확인.*대기/, root);
      await ask('브리핑', /대기 1건 · 진행 0건 · 완료 0건.*가상점검.*notion\.so/s);
      const change = await ask('업무 가상점검 진행으로 변경해줘', /대기 → 진행/);
      await ask('승인', /재조회 확인.*진행/, change);
      await ask('업무 브리핑해줘', /대기 0건 · 진행 1건 · 완료 0건.*가상점검.*notion\.so/s);
      await control({ fault: 'database' });
      await ask('브리핑', /^미확인 · Notion 연결/);
      await control({ fault: null });
      await ask('브리핑', /진행 1건/);
      const { taskWrites, writes, count } = await control();
      assert.deepEqual([taskWrites, writes, count], [2, 0, 11]);
      assert.equal((await pool.query('select 1 from task_requests')).rowCount, 2);
      assert.equal((await pool.query('select 1 from reservations')).rowCount, 0);
      console.log('6 briefings, 11 replies, 2 approved writes, no reservations');
    } finally {
      try {
        if (stop) await stop();
      } finally {
        await stopFixture();
      }
    }
  },
  new URL('../../team/schema.sql', import.meta.url),
);
