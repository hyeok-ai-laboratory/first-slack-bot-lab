import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { available, cluster } from '../experiments/8/cluster.mjs';
import { fixtures } from '../experiments/10/mention.mjs';
import { fixtureTarget } from '../team/target.mjs';

test(
  '실제 기동 분기는 팀과 비공개 채널이 확인되기 전 승인 범위를 연결하지 않는다',
  { skip: !available },
  async (t) => {
    const { channel } = fixtures();
    const file = Object.entries({
      ...fixtureTarget,
      SLACK_TEAM: channel.context_team_id,
      SLACK_TESTER: 'ULAB',
      SLACK_CHANNEL: channel.id,
      SLACK_APP_TOKEN: 'fixture-app',
      SLACK_BOT_TOKEN: 'fixture-bot',
      NOTION_TOKEN: 'fixture-note',
    })
      .map(([k, v]) => k + '=' + v)
      .join('\n');
    const saved = process.env.LAB_MOCK;
    process.env.LAB_MOCK = '0';
    const real = fs.readFileSync;
    const reader = t.mock.method(fs, 'readFileSync', (path, ...args) =>
      path === '/run/secrets/team' ? file : real(path, ...args),
    );
    syncBuiltinESMExports();
    t.after(() => {
      reader.mock.restore();
      syncBuiltinESMExports();
      if (saved === undefined) delete process.env.LAB_MOCK;
      else process.env.LAB_MOCK = saved;
    });
    let members = ['UBOT', 'ULAB'];
    let workspace = 'TOTHER',
      shared = false;
    const calls = [];
    t.mock.method(globalThis, 'fetch', async (url, options) => {
      const { origin, pathname } = new URL(url);
      assert.equal(origin, 'https://slack.com');
      assert.equal(options.headers.Authorization, 'Bearer fixture-bot');
      calls.push(pathname);
      if (pathname === '/api/auth.test')
        return Response.json({ ok: true, team_id: workspace, user_id: 'UBOT', bot_id: 'BBOT' });
      if (pathname === '/api/conversations.info')
        return Response.json({ ok: true, channel: { ...channel, is_shared: shared } });
      if (pathname === '/api/conversations.members') return Response.json({ ok: true, members });
      assert.fail('unexpected request');
    });
    const api = await import('../team/api.mjs');
    assert.equal(api.mock, false);
    await cluster(
      async (lab) => {
        t.mock.method(api.pool, 'query', (...args) => lab.pool.query(...args));
        await assert.rejects(api.init(), /Unexpected Slack workspace/);
        assert.deepEqual(calls.splice(0), ['/api/auth.test']);
        workspace = channel.context_team_id;
        shared = true;
        await assert.rejects(api.init(), /Test channel unavailable/);
        assert.deepEqual(calls.splice(0), ['/api/auth.test', '/api/conversations.info']);
        assert.equal((await lab.pool.query('select 1 from bot_write_control')).rowCount, 0);
        shared = false;
        members.push('UOTHER');
        await assert.rejects(api.init(), /Test channel unavailable/);
        assert.equal((await lab.pool.query('select 1 from bot_write_control')).rowCount, 0);
        calls.length = 0;
        members.pop();
        await api.init();
        assert.deepEqual(calls, [
          '/api/auth.test',
          '/api/conversations.info',
          '/api/conversations.members',
        ]);
        assert.deepEqual(
          (await lab.pool.query('select paused,revision::int from bot_write_control')).rows,
          [{ paused: true, revision: 1 }],
        );
        assert(api.cfg.scope.split(':').includes('ULAB'));
        assert(await api.member('ULAB'));
        members.push('UOTHER');
        assert.equal(await api.member('ULAB'), false);
        members = ['UOTHER', 'UBOT'];
        assert.equal(await api.member('UOTHER'), false);
      },
      new URL('../team/schema.sql', import.meta.url),
    );
  },
);
