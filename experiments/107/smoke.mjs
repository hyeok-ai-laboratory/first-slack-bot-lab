import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { cluster } from '../8/cluster.mjs';
import { local } from '../64/local.mjs';
import { until, mentions } from '../74/events.mjs';

await cluster(
  async (lab) => {
    const { pool } = lab;
    const { fixture, worker, control } = await local(lab, 'tasks');
    // Enable the second page only in the disposable mock configuration.
    const path = lab.home + '/team/target.mjs';
    const source = readFileSync(path, 'utf8');
    const anchor = 'export const fixtureTarget = {';
    assert.equal(source.split(anchor).length, 2);
    const second = 'ffffffffffff4fff8fffffffffffffff';
    writeFileSync(path, source.replace(anchor, anchor + "NOTION_CHECK_NOTE:'" + second + "',"));
    const stopFixture = fixture();
    let stop;
    try {
      stop = worker();
      await until(
        'socket',
        async () =>
          (await pool.query('select 1 from socket_health where connected')).rowCount === 1,
        95000,
      );
      const ask = mentions(pool, control);
      const preview = '회의록 반영해줘';
      const first = await ask(preview, /대기 → 진행.*notion\.so.*일치한 대조 회의록/s);
      await ask('그 이유는?', /일치한 대조 회의록.*변경 사유 미확인/s, first);
      const { posts } = await control({ from: 0 });
      for (const p of posts) {
        assert.equal(p.text.match(/https:\/\/www.notion.so\//g).length, 2);
        assert(p.text.includes(second));
      }
      await control({ comparison: '완료' });
      await ask('승인', /중단|종료/, first);
      await ask(preview, /^미확인/);
      await control({ comparison: null });
      await ask(preview, /^미확인/);
      await control({ comparison: '진행', fault: 'checkOffline' });
      await ask(preview, /^미확인/);
      await control({ fault: null });
      await ask('승인', /종료/, first);
      const revised = await ask(preview, /대기 → 진행/);
      await control({ comparison: '진행' });
      await ask('승인', /중단|종료/, revised);
      assert.equal((await control()).writes, 0);
      const fresh = await ask(preview, /대기 → 진행/);
      await ask('승인', /재조회 확인.*진행/, fresh);
      await ask('승인', /재조회 확인.*진행/, fresh);
      await ask('그 이유는?', /일치한 대조 회의록/, fresh);
      await ask('업무 목록', /^조회된 업무가 없습니다/);
      await until('acks', async () => (await control()).acks === 28);
      const r = await control();
      assert.deepEqual([r.count, r.writes, r.taskWrites], [14, 1, 0]);
      console.log(
        'two sources, blocked writes 0, verified writes',
        r.writes,
        'acks',
        r.acks,
        'posts',
        r.count,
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
