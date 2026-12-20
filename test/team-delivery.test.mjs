import test from 'node:test';
import assert from 'node:assert/strict';
import { available, cluster } from '../experiments/8/cluster.mjs';
import { fixtureTarget, target } from '../team/target.mjs';
import { fixtures } from '../experiments/10/mention.mjs';

test(
  '재전송 직전 소속 이탈과 이전 범위의 불확실한 쓰기는 승인을 허용하지 않는다',
  { skip: !available },
  async (t) => {
    const saved = process.env.LAB_MOCK;
    process.env.LAB_MOCK = '1';
    t.after(() => {
      if (saved === undefined) delete process.env.LAB_MOCK;
      else process.env.LAB_MOCK = saved;
    });
    const api = await import('../team/api.mjs');
    const { processEvent, respond } = await import('../team/approval.mjs');
    const cfg = target(fixtureTarget);
    const { channel } = fixtures();
    const posts = [];
    let drop = false,
      moved = false,
      writes = 0;
    const text = (plain_text) => [{ type: 'text', plain_text }];
    t.mock.method(globalThis, 'fetch', async (url, opts) => {
      const endpoint = new URL(url);
      assert.equal(endpoint.origin, 'http://fixture:8080');
      const ok = (o) => Response.json({ ok: true, ...o });
      const parent = {
        type: 'data_source_id',
        database_id: cfg.database,
        data_source_id: cfg.source,
      };
      const page = {
        object: 'page',
        archived: false,
        in_trash: false,
        last_edited_time: '1',
        parent,
      };
      switch (endpoint.pathname) {
        case '/auth.test':
          return ok({ team_id: channel.context_team_id, user_id: 'ULABBOT' });
        case '/conversations.info':
          return ok({ channel });
        case '/conversations.members':
          return ok({ members: ['ULABBOT', 'ULABUSER'] });
        case '/chat.postMessage':
          posts.push(JSON.parse(opts.body).text);
          if (drop) throw Error('lost reply');
          return ok({ ts: '1700000000.000002' });
        case '/pages/' + cfg.note:
          return ok({
            ...page,
            id: cfg.note,
            properties: { 확정: { checkbox: true }, 결정: { rich_text: text('A → 진행') } },
          });
        case '/pages/' + cfg.task:
          if (opts.method === 'PATCH') writes++;
          if (moved) parent.database_id = cfg.source;
          return ok({
            ...page,
            id: cfg.task,
            properties: {
              제목: { type: 'title', title: text('A') },
              상태: { rich_text: text('대기') },
            },
          });
        default:
          throw Error('unexpected route');
      }
    });
    await cluster(
      async ({ pool, config, restart }) => {
        Object.assign(api.pool.options, config);
        try {
          await api.init();
          const event = async (id, thread, intent) => {
            await pool.query(
              "insert into inbox(id,scope,actor,thread,intent,event_ts) values($1,$2,'ULABUSER',$3,$4,'1700000000.000003')",
              [id, api.cfg.scope, thread, intent],
            );
            assert.equal(await processEvent(id), true);
          };
          await event('EvConcurrent', 'parallel', 'preview');
          await Promise.all(Array.from({ length: 6 }, () => respond('EvConcurrent')));
          const parallel = posts.length;
          await event('EvLost', 'lost', 'preview');
          drop = true;
          await assert.rejects(respond('EvLost'), /lost reply/);
          drop = false;
          // Drain the separate API client pool before restarting the disposable DB.
          const clients = await Promise.all(
            Array.from({ length: api.pool.totalCount }, () => api.pool.connect()),
          );
          for (const client of clients) client.release(true);
          pool = await restart();
          await api.init();
          assert.equal(await processEvent('EvLost'), false);
          await respond('EvLost');
          console.log('simultaneous', parallel, 'ambiguous', posts.length - parallel);
          assert.equal(parallel, 1);
          assert.equal(posts.length, 2);
          await event('EvDeny', 'lost', 'approve');
          await respond('EvDeny');
          assert.match(posts.at(-1), /제안이 전달된 다음/);
          await event('EvPreview', 'a', 'preview');
          moved = true;
          assert.equal(await processEvent('EvPreview'), true);
          await respond('EvPreview');
          assert.match(posts.at(-1), /미확인/);
          assert.doesNotMatch(posts.at(-1), /A → 진행|https/);
          moved = false;
          await event('EvApprove', 'a', 'approve');
          await respond('EvApprove');
          assert.match(posts.at(-1), /제안이 전달된 다음/);
          await event('EvNext', 'b', 'preview');
          await respond('EvNext');
          assert.match(posts.at(-1), /A → 진행/);
          await pool.query(
            "insert into proposal(scope,thread,actor,snapshot,state) values($1,'prev','ULABUSER','{}','writing')",
            ['legacy:' + fixtureTarget.NOTION_TASK.toUpperCase()],
          );
          await event('EvAgain', 'b', 'approve');
          await respond('EvAgain');
          assert.match(posts.at(-1), /반영 여부 미확인/);
          assert.equal(writes, 0);
        } finally {
          await api.pool.end();
        }
      },
      new URL('../team/schema.sql', import.meta.url),
    );
  },
);
