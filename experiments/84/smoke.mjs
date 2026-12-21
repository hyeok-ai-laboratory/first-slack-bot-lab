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
      const status = async () => (await pool.query('select * from note_sync')).rows[0];
      const history = async () =>
        (await pool.query('select decision from note_history order by edited')).rows.map(
          (r) => r.decision,
        );
      await ask('회의록 수집', /수집 완료/);
      const root = await ask('회의록 반영해줘', /대기 → 진행/);
      assert.deepEqual(await history(), ['A → 진행']);
      const initial = (await status()).scheduled_at;
      await control({ confirmed: false });
      await until(
        'scheduled withdrawal',
        async () => (await status()).scheduled_result === 'withdrawn',
        90000,
      );
      const withdrawn = (await status()).scheduled_at;
      assert(withdrawn > initial);
      assert.equal((await control()).count, 2);
      await control({ confirmed: true });
      await ask('승인', /종료/, root);
      assert.equal((await control()).writes, 0);
      const second = await ask('회의록 반영해줘', /대기 → 진행/);
      await control({ revise: '완료' });
      await until(
        'scheduled revision',
        async () => (await status()).scheduled_at > withdrawn,
        90000,
      );
      const revised = await status();
      assert.equal(revised.scheduled_result, 'ready');
      assert.equal((await control()).count, 4);
      await ask('승인', /종료/, second);
      assert.equal((await control()).writes, 0);
      await control({ fault: 'source' });
      await ask('회의록 수집', /미확인/);
      await control({ fault: null });
      const last = await ask('회의록 반영해줘', /대기 → 완료/);
      await ask('승인', /재조회 확인.*완료/, last);
      await ask('결과', /재조회 확인.*완료/, last);
      await ask('승인', /재조회 확인.*완료/, last);
      assert.deepEqual(await history(), ['A → 진행', 'A → 진행', 'A → 완료']);
      const r = await control();
      assert.deepEqual([r.writes, r.count, r.status], [1, 10, '완료']);
      console.log(
        'scheduled withdrawn → ready ms',
        revised.scheduled_at - withdrawn,
        'versions 3, stale blocked 2, replies',
        r.count,
        'writes',
        r.writes,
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
