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
    const { processEvent, respond, scheduledCollection } = await import('../team/approval.mjs');
    const cfg = target(fixtureTarget);
    const { channel } = fixtures();
    const posts = [];
    const checkId = 'ffffffffffff4fff8fffffffffffffff';
    let checkTime = '2030-02-01T00:00:00.000Z',
      checkQuote = 'A → 진행',
      checkConfirmed = true,
      checkFailure = false,
      foreign = false;
    const goodReceipt = { channel: channel.id, ts: '1700000000.000002' };
    let receipt = goodReceipt;
    let denied = false;
    let decision = '진행',
      noteTime = '2030-01-01T00:00:00.000Z',
      drop = false,
      withdrawOnRead = false,
      moved = false,
      confirmed = true,
      offline = false,
      failTask = false,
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
        case '/graphql':
          if (denied) return new Response('', { status: 403 });
          return ok({
            data: {
              repo: {
                id: 'RepoLab',
                issue: {
                  id: 'IssueLab',
                  number: 7,
                  state: 'OPEN',
                  stateReason: null,
                  repository: { id: 'RepoLab' },
                },
                pr: {
                  id: 'PullLab',
                  number: 9,
                  state: 'MERGED',
                  repository: { id: 'RepoLab' },
                  closingIssuesReferences: {
                    totalCount: 1,
                    pageInfo: { hasNextPage: false },
                    nodes: [{ id: 'IssueLab' }],
                  },
                },
              },
              item: {
                id: 'ItemLab',
                isArchived: false,
                project: { id: 'BoardLab' },
                content: { id: 'IssueLab' },
                status: { optionId: 'opt2' },
              },
            },
          });
        case '/auth.test':
          return ok({ team_id: channel.context_team_id, user_id: 'ULABBOT' });
        case '/conversations.info':
          return ok({ channel });
        case '/conversations.members':
          return ok({ members: ['ULABBOT', 'ULABUSER'] });
        case '/chat.postMessage':
          posts.push(JSON.parse(opts.body).text);
          if (drop) throw Error('lost reply');
          return ok(receipt);
        case '/pages/' + checkId:
          assert.equal(opts.method, 'GET');
          if (checkFailure) throw Error('mock offline');
          if (foreign) parent.database_id = cfg.source;
          return ok({
            ...page,
            id: checkId,
            last_edited_time: checkTime,
            properties: {
              확정: { checkbox: checkConfirmed },
              결정: { rich_text: checkQuote ? text(checkQuote) : [] },
            },
          });
        case '/pages/' + cfg.note:
          if (offline) throw Error('mock offline');
          return ok({
            ...page,
            id: cfg.note,
            last_edited_time: noteTime,
            properties: {
              확정: { checkbox: confirmed },
              결정: { rich_text: text('A → ' + decision) },
            },
          });
        case '/pages/' + cfg.task:
          if (opts.method === 'PATCH') writes++;
          if (failTask) throw Error('task offline');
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
          await t.test('응답 채널이 다르거나 빠진 제안은 승인과 재전송 근거가 아니다', async () => {
            for (const [id, invalid] of [
              ['Wrong', { ...goodReceipt, channel: 'COTHER' }],
              ['FalseFlag', { ...goodReceipt, ok: 'false' }],
              ['Missing', { ts: goodReceipt.ts }],
              ['Array', { ...goodReceipt, ts: [goodReceipt.ts] }],
            ]) {
              await event(id, id, 'preview');
              const before = posts.length;
              receipt = invalid;
              try {
                await assert.rejects(respond(id), /Slack (receipt|request)/);
              } finally {
                receipt = goodReceipt;
              }
              await reboot();
              assert.equal(await respond(id), false);
              assert.equal(posts.length, before + 1);
              const row = await pool.query(
                'select 1 from inbox where id=$1 and sending is not null and sent is null and response_ts is null',
                [id],
              );
              assert.equal(row.rowCount, 1);
              await event(id + 'Approve', id, 'approve');
              await respond(id + 'Approve');
              assert.match(posts.at(-1), /제안이 전달된 다음/);
              assert.equal(writes, 0);
            }
          });
          await t.test('기존 전송 기록만 있는 제안은 다시 확인해야 한다', async () => {
            await event('OldReceipt', 'oldreceipt', 'preview');
            assert(await respond('OldReceipt'));
            await pool.query("update inbox set receipt_verified=false where id='OldReceipt'");
            await event('OldApprove', 'oldreceipt', 'approve');
            await respond('OldApprove');
            assert.match(posts.at(-1), /제안이 전달된 다음/);
            assert.equal(writes, 0);
          });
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
          assert.match(posts.at(-1), /종료/);
          assert.equal(writes, 0);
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
              assert.equal(await scheduledCollection(), false);
              assert.equal(
                (await pool.query('select conflicted from note_history')).rows[0].conflicted,
                true,
              );
              noteTime = '2030-01-01T01:00:00.000Z';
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
          await t.test(
            '정기 수집의 경합, 중단, API 장애와 버전 역행 뒤에는 예전 승인으로 쓰지 않는다',
            async () => {
              const count = posts.length;
              assert.deepEqual(
                await Promise.all(Array.from({ length: 6 }, () => scheduledCollection())),
                Array(6).fill(true),
              );
              assert.equal(posts.length, count);
              assert.equal((await pool.query('select * from note_history')).rowCount, 2);
              for (const reason of ['older', 'unavailable', 'reading']) {
                await event('preview' + reason, reason, 'preview');
                await respond('preview' + reason);
                assert.match(posts.at(-1), /대기 → 진행/);
                if (reason === 'reading')
                  await pool.query("update note_sync set outcome='reading'");
                else {
                  offline = reason === 'unavailable';
                  if (!offline) noteTime = '2029-12-31T00:00:00.000Z';
                  assert.equal(await scheduledCollection(), false);
                  assert.equal(
                    (await pool.query('select scheduled_result from note_sync')).rows[0]
                      .scheduled_result,
                    reason,
                  );
                  offline = false;
                  noteTime = '2030-01-01T01:00:00.000Z';
                }
                await event('approve' + reason, reason, 'approve');
                await respond('approve' + reason);
                assert.match(posts.at(-1), /중단/);
                assert.equal(writes, 0);
              }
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
                "insert into proposal(scope,thread,actor,snapshot,state) values($1,'other','ULAB2',(select snapshot from proposal where thread='b'),'pending')",
                [api.cfg.scope],
              );
              await check('EvHold', 'b', 'hold', /보류했습니다/);
              assert.equal(
                (await pool.query("select state from proposal where thread='other'")).rows[0].state,
                'pending',
              );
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
              await check('EvSameTime', '1700000000.000007', 'preview', /미확인/);
              noteTime = '2030-01-02T00:00:00.000Z';
              await check('EvCorrected', '1700000000.000008', 'preview', /대기 → 완료/);
              assert.equal(
                (await pool.query("select state from proposal where thread='other'")).rows[0].state,
                'stale',
              );
            },
          );
          await t.test(
            '일부 조회 실패 중 관측한 철회 이후 과거 또는 같은 버전은 복구 근거가 아니다',
            async () => {
              noteTime = '2030-01-03T00:00:00.000Z';
              confirmed = false;
              failTask = true;
              assert.equal(await scheduledCollection(), false);
              await reboot();
              confirmed = true;
              failTask = false;
              for (const [time, expected] of [
                ['2030-01-02T00:00:00.000Z', 'older'],
                ['2030-01-03T00:00:00Z', 'withdrawn'],
                ['2030-02-30T00:00:00.000Z', 'invalid'],
              ]) {
                noteTime = time;
                assert.equal(await scheduledCollection(), false);
                assert.equal(
                  (await pool.query('select outcome from note_sync')).rows[0].outcome,
                  expected,
                );
              }
              noteTime = '2030-01-04T00:00:00.000Z';
              assert.equal(await scheduledCollection(), true);
            },
          );
          await t.test(
            '반영 후에도 수집 중단과 충돌, 발송 직전 변경은 이전 비교를 차단한다',
            async () => {
              const prepare = async (id, time) => {
                decision = '대기';
                noteTime = time;
                await event(id, id, 'preview');
                await respond(id);
                // Simulate a previously applied decision matching the current task.
                await pool.query(
                  "update proposal set state='applied' where thread=$1 and scope=$2 and state='unchanged'",
                  [id, api.cfg.scope],
                );
                await event(id + 'History', id, 'history');
                const {
                  rows: [pending],
                } = await pool.query('select reply from inbox where id=$1', [id + 'History']);
                assert.match(pending.reply, /비교 · 완료 → 대기/);
              };
              await prepare('EvInterrupted', '2030-01-05T00:00:00.000Z');
              await pool.query("update note_sync set outcome='reading'");
              await reboot();
              assert.equal(await scheduledCollection(), false);
              assert.equal(await scheduledCollection(), true);
              const count = posts.length;
              assert.equal(await respond('EvInterruptedHistory'), false);
              assert.equal(posts.length, count);
              await event('EvGap', 'EvInterrupted', 'history');
              await respond('EvGap');
              assert.match(posts.at(-1), /직전 확정 결정 미확인/);
              decision = '완료';
              noteTime = '2030-01-06T00:00:00.000Z';
              assert(await scheduledCollection());
              await prepare('EvConflict', '2030-01-07T00:00:00.000Z');
              decision = '완료';
              assert.equal(await scheduledCollection(), false);
              decision = '대기';
              assert.equal(await respond('EvConflictHistory'), false);
              decision = '완료';
              noteTime = '2030-01-08T00:00:00.000Z';
              assert(await scheduledCollection());
              await prepare('EvChanged', '2030-01-09T00:00:00.000Z');
              noteTime = '2030-01-10T00:00:00.000Z';
              assert.equal(await respond('EvChangedHistory'), false);
              assert.equal(posts.length, count + 3);
            },
          );
          await t.test('진행 상황 회신의 대기 만료, 권한 철회와 복구 후 재전송 차단', async () => {
            const count = posts.length;
            await event('EvExpiredProgress', 'pg1', 'progress');
            await pool.query(
              "update inbox set received=now()-interval '5 minutes' where id='EvExpiredProgress'",
            );
            assert.equal(await respond('EvExpiredProgress'), false);
            await event('EvAccess', 'pg2', 'progress');
            denied = true;
            assert.equal(await respond('EvAccess'), false);
            assert.equal(posts.length, count);
            await event('EvUnknown', 'pg3', 'progress');
            assert(await respond('EvUnknown'));
            assert.match(posts.at(-1), /^개발 진행 상황 미확인/);
            assert.doesNotMatch(posts.at(-1), /OPEN|MERGED|Projects/);
            denied = false;
            assert.equal(await respond('EvAccess'), false);
            await event('EvNew', 'pg4', 'progress');
            assert(await respond('EvNew'));
            assert.match(posts.at(-1), /Issue #7 OPEN.*PR #9 MERGED/);
            assert.equal(posts.length, count + 2);
          });
          await t.test(
            '구독이 확인된 스레드에서만 장애마다 한 번씩 알리고 복구를 대조한다',
            async () => {
              const count = posts.length;
              const notices = async () =>
                (
                  await pool.query(
                    "select id from inbox where intent in ('urgent','recovery') order by received,id",
                  )
                ).rows.map((r) => r.id);
              const outage = async () => {
                offline = true;
                await Promise.all(Array.from({ length: 3 }, () => scheduledCollection()));
                const id = (await notices()).at(-1);
                assert.match(id, /^urgent:/);
                assert(await processEvent(id));
                return id;
              };
              const restore = async () => {
                offline = false;
                assert(await scheduledCollection());
                assert(await scheduledCollection());
              };
              offline = true;
              await scheduledCollection();
              await restore();
              await event('EvWatchLost', 'unconfirmed', 'watch_on', '1700000100.000001');
              receipt = { ...goodReceipt, channel: 'COTHER' };
              await assert.rejects(respond('EvWatchLost'), /receipt/);
              receipt = goodReceipt;
              offline = true;
              await scheduledCollection();
              await restore();
              assert.deepEqual(await notices(), []);
              await event('EvWatch', 'root', 'watch_on', '1700000101.000001');
              assert(await respond('EvWatch'));
              const early = await outage();
              offline = false;
              assert.equal(await respond(early), false);
              assert.deepEqual(await notices(), [early]);
              const lost = await outage();
              drop = true;
              await assert.rejects(respond(lost), /lost reply/);
              drop = false;
              await reboot();
              assert.equal(await respond(lost), false);
              await restore();
              assert.deepEqual(await notices(), [early, lost]);
              const first = await outage();
              const send = async (id) => {
                const results = await Promise.all(Array.from({ length: 6 }, () => respond(id)));
                assert.equal(results.filter(Boolean).length, 1);
              };
              await send(first);
              moved = true;
              offline = false;
              assert.equal(await scheduledCollection(), false);
              assert.deepEqual(await notices(), [early, lost, first]);
              moved = false;
              await restore();
              const recovery = first.replace('urgent', 'recovery');
              assert(await processEvent(recovery));
              const next = await outage();
              assert.equal(await respond(recovery), false);
              await send(next);
              await restore();
              const ok = next.replace('urgent', 'recovery');
              assert(await processEvent(ok));
              await send(ok);
              assert.deepEqual(await notices(), [early, lost, first, recovery, next, ok]);
              const unverified = await outage();
              await send(unverified);
              await restore();
              const blocked = unverified.replace('urgent', 'recovery');
              assert(await processEvent(blocked));
              await pool.query('update inbox set receipt_verified=false where id=$1', [unverified]);
              assert.equal(await respond(blocked), false);
              const pending = await outage();
              await event('EvWatchDelayed', 'other', 'watch_on', '1700000102.000001');
              await event('EvOff', 'stop', 'watch_off', '1700000103.000001');
              assert(await respond('EvOff'));
              assert.equal(await respond('EvWatchDelayed'), false);
              assert.equal(await respond(pending), false);
              await restore();
              offline = true;
              await scheduledCollection();
              await restore();
              assert.equal((await notices()).at(-1), pending);
              assert.deepEqual(
                posts.slice(count).map((s) => s.split(' ')[0]),
                ['이', '이', '긴급', '긴급', '긴급', '복구', '긴급', '회의록'],
              );
            },
          );
          await t.test(
            '대조 문서 누락과 철회, 재기동, 동일 버전의 충돌은 기존 승인과 인용을 막는다',
            async () => {
              const single = api.cfg.scope;
              fixtureTarget.NOTION_CHECK_NOTE = checkId;
              t.after(() => {
                delete fixtureTarget.NOTION_CHECK_NOTE;
              });
              await api.init();
              assert.notEqual(single, api.cfg.scope);
              assert(api.cfg.scope.endsWith(':' + cfg.task));
              decision = '진행';
              confirmed = true;
              noteTime = checkTime;
              assert(await scheduledCollection());
              await event('EvPair', 'pair', 'preview');
              assert(await respond('EvPair'));
              assert(posts.at(-1).includes(cfg.note) && posts.at(-1).includes(checkId));
              await event('EvPairedWhy', 'pair', 'why');
              const n = posts.length;
              checkTime = '2030-02-02T00:00:00.000Z';
              checkQuote = 'A → 완료';
              assert.equal(await respond('EvPairedWhy'), false);
              assert.equal(posts.length, n);
              await event('EvPairedApproval', 'pair', 'approve');
              assert(await respond('EvPairedApproval'));
              assert.match(posts.at(-1), /종료된 제안/);
              checkQuote = 'A → 진행';
              assert.equal(await scheduledCollection(), false);
              await reboot();
              assert.equal(await scheduledCollection(), false);
              checkTime = '2030-02-03T00:00:00.000Z';
              assert(await scheduledCollection());
              offline = true;
              checkConfirmed = false;
              checkQuote = null;
              checkTime = '2030-02-04T00:00:00.000Z';
              assert.equal(await scheduledCollection(), false);
              offline = false;
              checkConfirmed = true;
              checkQuote = 'A → 진행';
              await reboot();
              for (const day of ['03', '04']) {
                checkTime = '2030-02-' + day + 'T00:00:00.000Z';
                assert.equal(await scheduledCollection(), false);
              }
              checkTime = '2030-02-05T00:00:00.000Z';
              foreign = true;
              assert.equal(await scheduledCollection(), false);
              foreign = false;
              checkFailure = true;
              assert.equal(await scheduledCollection(), false);
              checkFailure = false;
              checkQuote = 'B → 진행';
              assert.equal(await scheduledCollection(), false);
              checkQuote = 'A → 진행';
              checkTime = '2030-02-06T00:00:00.000Z';
              assert(await scheduledCollection());
              await event('EvWaitingPair', 'different', 'preview');
              checkTime = '2030-02-07T00:00:00.000Z';
              assert.equal(await respond('EvWaitingPair'), false);
              checkFailure = true;
              confirmed = false;
              noteTime = '2030-02-08T00:00:00.000Z';
              assert.equal(await scheduledCollection(), false);
              checkFailure = false;
              confirmed = true;
              assert.equal(await scheduledCollection(), false);
              noteTime = '2030-02-09T00:00:00.000Z';
              assert(await scheduledCollection());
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
