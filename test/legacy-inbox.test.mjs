import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { available, cluster } from '../experiments/8/cluster.mjs';
import { fixtures } from '../experiments/10/mention.mjs';

const schema = new URL('../team/schema.sql', import.meta.url);
const migrate = readFileSync(schema, 'utf8');
// These views did not exist on the legacy database. Remove them before
// reconstructing its inbox, then require migration to recreate them.
const oldViews =
  'drop view joint_observation; drop view bot_observation; drop view bot_window; drop view bot_now;';

test(
  '구버전 발송 미확인 행은 초기화 후 직접 처리하거나 다시 보내지 않는다',
  { skip: !available },
  async (t) => {
    const previous = process.env.LAB_MOCK;
    process.env.LAB_MOCK = '1';
    t.after(() => {
      if (previous === undefined) delete process.env.LAB_MOCK;
      else process.env.LAB_MOCK = previous;
    });
    const api = await import('../team/api.mjs');
    const { processEvent, respond } = await import('../team/approval.mjs');
    const { channel } = fixtures();
    let posts = 0;
    t.mock.method(globalThis, 'fetch', async (url) => {
      const endpoint = new URL(url);
      assert.equal(endpoint.origin, 'http://fixture:8080');
      const ok = (data) => Response.json({ ok: true, ...data });
      switch (endpoint.pathname) {
        case '/auth.test':
          return ok({ team_id: channel.context_team_id, user_id: 'ULABBOT' });
        case '/conversations.info':
          return ok({ channel });
        case '/conversations.members':
          return ok({ members: ['ULABBOT', 'ULABUSER'] });
        case '/chat.postMessage':
          posts++;
          return ok({ channel: channel.id, ts: '1700000000.000002' });
        default:
          throw Error('unexpected request');
      }
    });
    await cluster(async ({ pool, config }) => {
      Object.assign(api.pool.options, config);
      try {
        await api.init();
        await pool.query(
          oldViews + 'alter table inbox drop column if exists legacy_hold, drop column sending',
        );
        await pool.query(
          `insert into inbox(id,scope,actor,thread,intent,attempts,reply)
        values('EvOld',$1,'ULABUSER','a','preview',1,'old reply')`,
          [api.cfg.scope],
        );
        await api.init();
        assert.equal(
          (await pool.query('select pending_posts from bot_observation')).rows[0].pending_posts,
          '1',
        );
        await respond('EvOld');
        assert.equal(posts, 0);
        assert.equal(await processEvent('EvOld'), false);
        await pool.query(
          `insert into inbox(id,scope,actor,thread,intent,attempts,reply)
        values('EvNew',$1,'ULABUSER','b','preview',1,'new reply')`,
          [api.cfg.scope],
        );
        await api.init();
        await respond('EvNew');
        assert.equal(posts, 1);
      } finally {
        await api.pool.end();
      }
    }, schema);
  },
);

test(
  '전환 실패는 롤백되고 재시작과 반복 초기화가 격리 대상을 늘리지 않는다',
  { skip: !available },
  async () => {
    await cluster(async ({ pool, restart }) => {
      await pool.query(`
      ${oldViews}
      alter table inbox drop column legacy_hold;
      insert into inbox(id,scope,actor,thread,intent,attempts,reply,sent,sending,response_ts,reply_snapshot)
      values
      ('a','lab','reviewer','a','preview',0,null,null,null,null,null),
      ('b','lab','reviewer','b','approve',1,null,null,null,null,null),
      ('c','lab','reviewer','c','preview',0,'cached',null,null,null,null),
      ('d','lab','reviewer','d','preview',null,null,null,null,null,null),
      ('e','lab','reviewer','e','preview',1,'ok',now(),null,'receipt',null),
      ('f','lab','reviewer','f','preview',1,'pending',null,now(),null,null),
      ('g','lab','reviewer','g','preview',0,null,null,null,'receipt',null),
      ('h','lab','reviewer','h','preview',0,null,null,null,null,'{}');
    `);
      await assert.rejects(pool.query(migrate + '\nselect 1/0;'), { code: '22012' });
      assert.equal(
        (
          await pool.query(
            "select count(*)::int n from pg_attribute where attrelid='inbox'::regclass and attname='legacy_hold' and not attisdropped",
          )
        ).rows[0].n,
        0,
      );
      assert.equal(
        (await pool.query("select to_regclass('bot_observation') as restored")).rows[0].restored,
        null,
      );
      await pool.query(migrate);
      await pool.query("update inbox set attempts=1 where id='a'");
      const restarted = await restart();
      await restarted.query(migrate);
      assert.equal(
        (await restarted.query('select pending_posts from bot_observation')).rows[0].pending_posts,
        '6',
      );
      const { rows } = await restarted.query('select id, legacy_hold from inbox order by id');
      assert.deepEqual(
        rows.filter((r) => r.legacy_hold).map((r) => r.id),
        ['b', 'c', 'd', 'g', 'h'],
      );
      assert.equal(rows.length, 8);
      assert.equal(
        (
          await restarted.query(
            "select 1 from inbox where id='e' and sent is not null and response_ts='receipt'",
          )
        ).rowCount,
        1,
      );
      assert.equal(
        (
          await restarted.query(
            "select 1 from inbox where id='f' and sending is not null and sent is null",
          )
        ).rowCount,
        1,
      );
    }, schema);
  },
);
