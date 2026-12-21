import test from 'node:test';
import assert from 'node:assert/strict';
import { available, cluster } from '../experiments/8/cluster.mjs';
import { fixtures } from '../experiments/10/mention.mjs';
import { scheduleCommand } from '../team/calendar.mjs';
import { enqueueDue } from '../team/schedule.mjs';

test(
  '채널 한정 모드에서 개인 예약·기존 대기 알림·다른 주소를 차단하고 지정 채널만 허용한다',
  { skip: !available },
  async (t) => {
    process.env.LAB_MOCK = '1';
    process.env.LAB_CHANNEL_ONLY = '1';
    const api = await import('../team/api.mjs');
    const { processEvent, respond } = await import('../team/approval.mjs');
    const { channel } = fixtures();
    const posts = [];
    t.mock.method(globalThis, 'fetch', async (url, opts) => {
      const u = new URL(url);
      assert.equal(u.origin, 'http://fixture:8080');
      const ok = (x) => Response.json({ ok: true, ...x });
      switch (u.pathname) {
        case '/auth.test':
          return ok({ team_id: channel.context_team_id, user_id: 'ULABBOT' });
        case '/conversations.info':
          return ok({ channel });
        case '/conversations.members':
          return ok({ members: ['ULABBOT', 'ULABUSER'] });
        case '/chat.postMessage':
          posts.push(JSON.parse(opts.body));
          return ok({ channel: channel.id, ts: '1700000001.000001' });
        default:
          throw Error('unexpected endpoint');
      }
    });
    await cluster(
      async ({ pool, config }) => {
        Object.assign(api.pool.options, config);
        try {
          await api.init();
          const { scope } = api.cfg;
          await pool.query(
            "insert into inbox(id,scope,actor,thread,intent,reply) values('cached',$1,'ULABUSER','t','schedule','비공개')",
            [scope],
          );
          assert.equal(await respond('cached'), false);
          const add = async (id, intent, cmd) => {
            await pool.query(
              "insert into inbox(id,scope,actor,thread,intent,command) values($1,$2,'ULABUSER','t',$3,$4)",
              [id, scope, intent, cmd],
            );
            await processEvent(id);
            return respond(id);
          };
          await add('personal', 'schedule', scheduleCommand('5분뒤 알림줘', Date.now()));
          assert.equal((await pool.query('select 1 from reservations')).rowCount, 0);
          assert.match(posts[0].text, /개인 알림/);
          await pool.query(
            `insert into reservations(scope,actor,thread,kind,title,due,every_days,audience,queued)
 values ($1,'ULABUSER','t','알림','비공개',now(),0,'personal',true)`,
            [scope],
          );
          const command = {
            id: 1,
            rev: 1,
            audience: 'personal',
            title: '비공개',
            kind: '알림',
            due: Date.now(),
          };
          assert.equal(await add('old', 'notify', command), false);
          assert.equal(await add('mismatch', 'notify', { ...command, audience: 'channel' }), false);
          await add('list', 'schedule', scheduleCommand('알림 목록', Date.now()));
          await add('create', 'schedule', scheduleCommand('5분뒤 채널에 점검 알림', Date.now()));
          await pool.query('update reservations set due=now()');
          await enqueueDue(pool, scope, true);
          const { rows } = await pool.query("select id from inbox where id like 'due:%'");
          assert.equal(rows.length, 1);
          await processEvent(rows[0].id);
          assert(await respond(rows[0].id));
          for (const dest of ['ULABUSER', 'COTHER', undefined])
            await assert.rejects(api.slack('chat.postMessage', { channel: dest }), /destination/);
          assert.equal(posts.length, 4);
          assert(posts.every((p) => p.channel === 'CLABONLY' && !p.text.includes('비공개')));
          assert.match(posts.at(-1).text, /점검/);
          console.log('mock channel', posts.length, 'outside 0, personal reserved 0');
        } finally {
          await api.pool.end();
        }
      },
      new URL('../team/schema.sql', import.meta.url),
    );
  },
);
