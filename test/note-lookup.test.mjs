import assert from 'node:assert/strict';
import test from 'node:test';
import { available, cluster } from '../experiments/8/cluster.mjs';
import { fixtures } from '../experiments/10/mention.mjs';
import { sample, ids, check, text } from '../experiments/130/fixture.mjs';
import { parse } from '../team/policy.mjs';

test('새 멘션의 정확한 업무명만 회의록 근거 조회로 받는다', () => {
  const {
    channel,
    events: [root, reply],
  } = fixtures();
  const cfg = {
    team: root.team_id,
    app: root.api_app_id,
    channel: channel.id,
    bot: 'ULABBOT',
    tester: root.event.user,
  };
  const request = (command, payload = root) =>
    parse(
      { ...payload, event: { ...payload.event, text: '<@ULABBOT> 회의록 근거 ' + command } },
      cfg,
    );
  const e = request('문서 1');
  assert.equal(e.intent, 'evidence');
  assert.deepEqual(e.command, { name: '문서 1' });
  for (const bad of ['', 'A\nB', 'A <@USER>', 'a'.repeat(61)])
    assert.equal(request(bad), undefined);
  assert.equal(request('A', reply), undefined);
});

test(
  '읽기 전용 인용은 본인의 접수된 스레드와 최신 확정 출처에만 연결한다',
  { skip: !available },
  async (t) => {
    process.env.LAB_MOCK = '1';
    const api = await import('../team/api.mjs');
    const { processEvent, respond } = await import('../team/approval.mjs');
    const [auth, info, members, , note, task, second] = sample();
    const posts = [];
    let invalid = false,
      other = 0;
    members.members.push('UOTHER');
    t.mock.method(globalThis, 'fetch', async (url, opts) => {
      const path = new URL(url).pathname;
      if (path === '/chat.postMessage') {
        const body = JSON.parse(opts.body);
        posts.push(body);
        return Response.json({
          ok: true,
          channel: invalid ? 'COTHER' : body.channel,
          ts: '1700000001.000002',
        });
      }
      const row = {
        '/auth.test': auth,
        '/conversations.info': info,
        '/conversations.members': members,
        ['/pages/' + ids.note]: note,
        ['/pages/' + ids.task]: task,
        ['/pages/' + check]: second,
      }[path];
      if (!row || (path.startsWith('/pages/') && opts.method !== 'GET')) other++;
      return Response.json(row);
    });
    await cluster(
      async ({ pool, config }) => {
        Object.assign(api.pool.options, config);
        try {
          await api.init();

          let seq = 0;
          const root = '1700000000.000001';
          async function prepare(
            intent = 'evidence',
            thread = root,
            actor = 'ULAB',
            name = 'A',
            ts = '1700000002.000003',
          ) {
            const id = 'EvLookup' + ++seq;
            await pool.query(
              'insert into inbox(id,scope,actor,thread,event_ts,intent,command) values($1,$2,$3,$4,$5,$6,$7)',
              [
                id,
                api.cfg.scope,
                actor,
                thread,
                intent === 'evidence' ? thread : ts,
                intent,
                intent === 'evidence' ? { name } : null,
              ],
            );
            assert(await processEvent(id));
            return id;
          }
          async function answer(...args) {
            const id = await prepare(...args);
            assert(await respond(id));
            assert.equal(await respond(id), false);
            const post = posts.at(-1);
            assert.equal(post.thread_ts, args[1] ?? root);
            assert.equal(post.channel, info.channel.id);
            return post.text;
          }
          const single = await answer('evidence', 'single');
          assert(single.includes(note.last_edited_time));
          assert(!single.includes(check));
          api.cfg.checkNote = check;
          const confirmed = await answer();
          assert.match(confirmed, /A → 진행/);
          assert(confirmed.includes(ids.note) && confirmed.includes(check));
          assert.match(await answer('why'), /변경 사유 미확인/);
          assert.match(await answer('history'), /직전 확정 결정 미확인/);
          assert.match(await answer('approve'), /제안이 없습니다/);
          for (const args of [
            ['why', root, 'UOTHER'],
            ['history', 'other'],
            ['why', root, 'ULAB', 'A', '1700000001.000001'],
            ['evidence', 'wrong', 'ULAB', 'AA'],
          ]) {
            const denied = await answer(...args);
            assert.match(denied, /미확인/);
            assert.doesNotMatch(denied, /notion|진행/);
          }
          const bad = await prepare('evidence', 'missing');
          invalid = true;
          await assert.rejects(respond(bad), /receipt/);
          invalid = false;
          assert.doesNotMatch(await answer('why', 'missing'), /notion|진행/);
          const delayed = await prepare('why');
          const pending = await prepare('evidence', 'pending');
          note.last_edited_time = '2030-01-02T00:00:00Z';
          assert.equal(await respond(delayed), false);
          assert.equal(await respond(pending), false);
          assert.doesNotMatch(await answer('why'), /notion|진행/);
          second.properties.결정.rich_text = text('A → 완료');
          second.last_edited_time = note.last_edited_time;
          assert.doesNotMatch(await answer('evidence', 'conflict'), /notion|진행/);
          assert.equal(other, 0);
          assert.equal(
            (await pool.query('select 1 from proposal union all select 1 from task_requests'))
              .rowCount,
            0,
          );
        } finally {
          await api.pool.end();
        }
      },
      new URL('../team/schema.sql', import.meta.url),
    );
  },
);
