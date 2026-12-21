// Run in a disposable integration tree with the main #64 and #74 harnesses.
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
      const first = await ask('회의록 반영해줘', /대기 → 진행/);
      await ask('변경 이력', /직전 확정 결정 미확인/, first);
      await control({ revise: '완료' });
      const second = await ask('회의록 반영해줘', /대기 → 완료/);
      await ask(
        '변경 이력',
        /확정 회의록 “A → 완료” · https:.*\n직전 수집 버전과 비교 · 진행 → 완료/,
        second,
      );
      await ask('그 이유는?', /변경 사유 미확인/, second);
      await ask('변경 이력', /^종료/, first);
      assert.equal((await control()).writes, 0);
      await ask('승인', /재조회 확인.*완료/, second);
      await ask('변경 이력', /비교 · 진행 → 완료/, second);
      await control({ fault: 'source' });
      await ask('회의록 수집', /미확인/);
      await control({ fault: null });
      await ask('변경 이력', /직전 확정 결정 미확인/, second);
      await control({ confirmed: false });
      await ask('변경 이력', /^반영 여부 미확인/, second);
      const r = await control();
      assert.deepEqual([r.acks, r.count, r.writes, r.taskWrites], [22, 11, 1, 0]);
      console.log(
        'duplicate deliveries 22, replies',
        r.count,
        'approval writes',
        r.writes,
        'history writes 0',
      );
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
