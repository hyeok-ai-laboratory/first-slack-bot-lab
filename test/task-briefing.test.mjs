import test from 'node:test';
import assert from 'node:assert/strict';
import { fixtures } from '../experiments/10/mention.mjs';
import { available, cluster } from '../experiments/8/cluster.mjs';
import { taskCommand } from '../team/task-command.mjs';

test('업무 브리핑은 읽기 명령이며 제목 안의 동일 표현은 보존한다', () => {
  for (const text of ['브리핑', '업무 브리핑해줘', '할 일 브리핑'])
    assert.deepEqual(taskCommand(text), { op: 'brief' });
  assert.equal(taskCommand('업무 등록 브리핑').op, 'create');
  assert.equal(taskCommand('업무 브리핑 완료로 변경').op, 'change');
});
test(
  '집계 범위와 전달 직전 재조회 결과를 대조하고 확인되지 않은 내용을 숨긴다',
  { skip: !available },
  async (t) => {
    process.env.LAB_MOCK = '1';
    process.env.LAB_CHANNEL_ONLY = '1';
    const api = await import('../team/api.mjs');
    const { processEvent, respond } = await import('../team/approval.mjs');
    const { channel } = fixtures();
    let more = false;
    const posts = [];
    const threads = [];
    const text = (plain_text) => [{ type: 'text', plain_text }];
    const rows = [];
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
        case '/chat.postMessage': {
          const p = JSON.parse(opts.body);
          assert.equal(p.channel, channel.id);
          threads.push(p.thread_ts);
          posts.push(p.text);
          return ok({ channel: channel.id, ts: String(1700000000 + posts.length) + '.000001' });
        }
        case '/data_sources/' + api.cfg.source:
          return ok({
            id: api.cfg.source,
            parent: { type: 'database_id', database_id: api.cfg.database },
            properties: { 요청키: { type: 'rich_text' } },
          });
        case '/data_sources/' + api.cfg.source + '/query':
          return ok({ has_more: more, results: rows });
        default:
          throw Error('unexpected endpoint');
      }
    });
    await cluster(
      async ({ pool, config }) => {
        Object.assign(api.pool.options, config);
        try {
          await api.init();
          const { scope, database, source } = api.cfg;
          for (const [i, status] of ['대기', '대기', '대기', '진행', '완료'].entries()) {
            rows.push({
              object: 'page',
              id: String(i + 1).repeat(32),
              archived: false,
              in_trash: false,
              last_edited_time: '1',
              parent: { type: 'data_source_id', database_id: database, data_source_id: source },
              properties: {
                이름: { title: text('항목' + i) },
                상태: { rich_text: text(status) },
                확정: { checkbox: false },
                결정: { rich_text: [] },
                요청키: { rich_text: text('not-for-output') },
              },
            });
          }
          async function prepare(id) {
            await pool.query(
              "insert into inbox(id,scope,actor,thread,intent,command) values($1,$2,'ULABUSER',$1,'task',$3)",
              [id, scope, taskCommand('브리핑')],
            );
            assert(await processEvent(id));
          }
          await prepare('ok');
          assert(await respond('ok'));
          assert.equal(await respond('ok'), false);
          assert.deepEqual(threads, ['ok']);
          assert.match(posts[0], /총 5건.*대기 3건 · 진행 1건 · 완료 1건.*항목3.*외 1건/s);
          assert.equal(posts[0].match(/https:\/\/www.notion.so\//g).length, 3);
          assert.doesNotMatch(posts[0], /항목4|not-for-output/);
          await prepare('changed');
          rows[0].last_edited_time = '2';
          assert.equal(await respond('changed'), false);
          await prepare('busy');
          await pool.query(
            "insert into proposal(scope,thread,actor,snapshot,state) values($1,'note','ULABUSER','{}','writing')",
            [scope],
          );
          assert.equal(await respond('busy'), false);
          await prepare('unconfirmed');
          assert(await respond('unconfirmed'));
          assert.equal(posts.length, 2);
          await pool.query("update proposal set state='applied'");
          more = true;
          await prepare('partial');
          assert(await respond('partial'));
          more = false;
          rows.push(rows[0]);
          await prepare('duplicate');
          assert(await respond('duplicate'));
          for (const p of posts.slice(1)) {
            assert.match(p, /^미확인/);
            assert.doesNotMatch(p, /항목|총|notion\.so/);
          }
          rows.pop();
          for (const row of rows) row.properties.상태.rich_text = text('완료');
          await prepare('done');
          assert(await respond('done'));
          assert.match(posts.at(-1), /완료 5건.*미완료 업무가 없습니다/s);
          assert.doesNotMatch(posts.at(-1), /항목|notion\.so/);
          assert.deepEqual(threads, ['ok', 'unconfirmed', 'partial', 'duplicate', 'done']);
          const receipts = await pool.query(
            'select thread from inbox where sent is not null order by response_ts',
          );
          assert.deepEqual(
            receipts.rows.map((row) => row.thread),
            threads,
          );
          assert.equal((await pool.query('select 1 from task_requests')).rowCount, 0);
        } finally {
          await api.pool.end();
        }
      },
      new URL('../team/schema.sql', import.meta.url),
    );
  },
);
