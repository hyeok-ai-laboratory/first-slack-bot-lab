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
    let decision = '진행',
      noteTime = '2030-01-01T00:00:00.000Z',
      drop = false,
      withdrawOnRead = false,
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
            last_edited_time: noteTime,
            properties: { 확정: { checkbox: true }, 결정: { rich_text: text('A → ' + decision) } },
          });
        case '/pages/' + cfg.task:
          if (opts.method === 'PATCH') writes++;
          if (withdrawOnRead) channel.is_private = false;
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
          const event = async (id, thread, intent, ts = '1700000000.000003') => {
            await pool.query(
              "insert into inbox(id,scope,actor,thread,intent,event_ts) values($1,$2,'ULABUSER',$3,$4,$5)",
              [id, api.cfg.scope, thread, intent, ts],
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
          const reboot = async () => {
            // Drain the separate API client pool before restarting the disposable DB.
            const clients = await Promise.all(
              Array.from({ length: api.pool.totalCount }, () => api.pool.connect()),
            );
            for (const client of clients) client.release(true);
            pool = await restart();
            await api.init();
          };
          await reboot();
          assert.equal(await processEvent('EvLost'), false);
          await respond('EvLost');
          console.log('simultaneous', parallel, 'ambiguous', posts.length - parallel);
          assert.equal(parallel, 1);
          assert.equal(posts.length, 2);
          await event('EvDeny', 'lost', 'approve');
          await respond('EvDeny');
          assert.match(posts.at(-1), /제안이 전달된 다음/);
          await t.test('반려한 제안의 대기 중 인용은 다시 전송하지 않는다', async () => {
            await event('EvReady', 'ready', 'preview');
            await respond('EvReady');
            await event('EvWhy', 'ready', 'why');
            await event('EvReject', 'ready', 'reject');
            await respond('EvReject');
            assert.match(posts.at(-1), /반려했습니다/);
            const count = posts.length;
            await respond('EvWhy');
            await respond('EvWhy');
            assert.equal(posts.length, count);
            assert.equal(await processEvent('EvWhy'), false);
          });
          await event('EvPreview', 'a', 'preview');
          moved = true;
          assert.equal(await processEvent('EvPreview'), true);
          const beforeMove = posts.length;
          await respond('EvPreview');
          assert.equal(posts.length, beforeMove);
          moved = false;
          await event('EvApprove', 'a', 'approve');
          await respond('EvApprove');
          assert.match(posts.at(-1), /제안이 전달된 다음/);
          await t.test(
            '권한 상실과 만료, 원문 변경을 구분하고 재시작 뒤에도 재생하지 않는다',
            async () => {
              await event('EvPrivate', 'private', 'preview');
              await event('EvExpiry', 'expiry', 'preview');
              await event('EvChange', 'change', 'preview');
              const count = posts.length;
              withdrawOnRead = true;
              await respond('EvPrivate');
              withdrawOnRead = false;
              channel.is_private = true;
              await pool.query(
                "update proposal set created=now()-interval '31 minutes' where thread='expiry'",
              );
              await respond('EvExpiry');
              decision = '완료';
              await respond('EvChange');
              decision = '진행';
              await reboot();
              for (const id of ['EvPrivate', 'EvExpiry', 'EvChange']) {
                await respond(id);
                const result = await pool.query(
                  'select 1 from inbox where id=$1 and sent is null and sending is null and response_ts is null and suppressed_at is not null',
                  [id],
                );
                assert.equal(result.rowCount, 1);
              }
              assert.equal(posts.length, count);
            },
          );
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
          await t.test(
            '보류 뒤 복사본을 차단하고 재시작 후에도 수정된 근거를 요구한다',
            async () => {
              const check = async (id, thread, intent, pattern, ts) => {
                await event(id, thread, intent, intent === 'preview' ? thread : ts);
                await respond(id);
                assert.match(posts.at(-1), pattern);
              };
              await pool.query(
                "insert into proposal(scope,thread,actor,snapshot,state) values($1,'other','ULAB2','{}','pending')",
                [api.cfg.scope],
              );
              await check('EvHold', 'b', 'hold', /보류했습니다/);
              await check('EvCopy', 'parallel', 'approve', /종료/);
              await check('EvDelayed', '1700000000.000001', 'preview', /이전 요청/);
              await check('EvRetry', '1700000000.000004', 'preview', /대기 → 진행/);
              await check(
                'EvEdit',
                '1700000000.000004',
                'edit',
                /수정 요청을 기록/,
                '1700000000.000005',
              );
              await reboot();
              await check('EvReplay', '1700000000.000004', 'approve', /종료/);
              await check('EvUnedited', '1700000000.000006', 'preview', /변경된 확정 결정/);
              decision = '완료';
              await check('EvSameTime', '1700000000.000007', 'preview', /변경된 확정 결정/);
              noteTime = '2030-01-02T00:00:00.000Z';
              await check('EvCorrected', '1700000000.000008', 'preview', /대기 → 완료/);
              assert.equal(
                (await pool.query("select state from proposal where thread='other'")).rows[0].state,
                'pending',
              );
            },
          );
          assert.equal(writes, 0);
        } finally {
          await api.pool.end();
        }
      },
      new URL('../team/schema.sql', import.meta.url),
    );
  },
);
