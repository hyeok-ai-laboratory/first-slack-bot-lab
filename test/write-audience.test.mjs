import assert from 'node:assert/strict';
import test from 'node:test';
import { available, cluster } from '../experiments/8/cluster.mjs';
import { sample, ids, text } from '../experiments/130/fixture.mjs';

test(
  '원문 조회 중 채널 구성원 변경 시 승인 폐기와 새 승인 검증',
  { skip: !available },
  async (t) => {
    const saved = { ...process.env };
    process.env.LAB_MOCK = '1';
    process.env.LAB_WRITE_CONTROL = '1';
    t.after(() => {
      for (const k of ['LAB_MOCK', 'LAB_WRITE_CONTROL'])
        if (saved[k] === undefined) delete process.env[k];
        else process.env[k] = saved[k];
    });
    const api = await import('../team/api.mjs');
    const { processEvent, respond } = await import('../team/approval.mjs');
    const [auth, info, members, source, note, task] = sample();
    const other = { ...structuredClone(task), id: 'eeeeeeeeeeee4eee8eeeeeeeeeeeeeee' };
    other.properties.이름.title = text('B');
    const rows = [other];
    let fault,
      denied,
      posts = 0,
      writes = 0;
    function change() {
      if (fault === 'extra') members.members.push('UOTHER');
      if (fault === 'offline') denied = true;
      fault = null;
    }
    t.mock.method(globalThis, 'fetch', async (url, opts) => {
      const u = new URL(url);
      assert.equal(u.origin, 'http://fixture:8080');
      const ok = Response.json.bind(Response);
      switch (u.pathname) {
        case '/auth.test':
          return ok(auth);
        case '/conversations.info':
          return ok(info);
        case '/conversations.members':
          if (denied) throw Error('unavailable');
          return ok(members);
        case '/chat.postMessage':
          posts++;
          return ok({ ok: true, channel: info.channel.id, ts: '1700000000.000002' });
        case '/data_sources/' + ids.source:
          return ok(source);
        case '/data_sources/' + ids.source + '/query': {
          const name = JSON.parse(opts.body).filter.title.equals;
          change();
          return ok({
            has_more: false,
            results: rows.filter((p) => p.properties.이름.title[0].plain_text === name),
          });
        }
        case '/pages/' + ids.note:
          return ok(note);
        case '/pages/' + ids.task:
          if (opts.method === 'GET') {
            change();
            return ok(task);
          }
          break;
      }
      const create = u.pathname === '/pages' && opts.method === 'POST';
      assert(create || opts.method === 'PATCH');
      writes++;
      const { properties } = JSON.parse(opts.body);
      const page = create
        ? { ...structuredClone(other), id: 'ffffffffffff4fff8fffffffffffffff' }
        : u.pathname === '/pages/' + ids.task
          ? task
          : other;
      page.properties.상태.rich_text = text(properties.상태.rich_text[0].text.content);
      if (properties.요청키)
        page.properties.요청키.rich_text = text(properties.요청키.rich_text[0].text.content);
      if (create) {
        page.properties.이름.title = text('C');
        rows.push(page);
      }
      return ok(page);
    });
    await cluster(
      async ({ pool, config }) => {
        Object.assign(api.pool.options, config);
        try {
          await api.init();
          api.cfg.tester = 'ULAB';
          await pool.query('select switch_approvals(1,false)');
          let n = 0;
          async function add(thread, intent, command) {
            const id = 'EvPin' + ++n;
            await pool.query(
              "insert into inbox(id,scope,actor,thread,intent,command,event_ts) values($1,$2,'ULAB',$3,$4,$5,to_char(extract(epoch from clock_timestamp()),'FM9999999999.000000'))",
              [id, api.cfg.scope, thread, intent, command],
            );
            return id;
          }
          for (const command of [
            null,
            { op: 'change', name: 'B', status: '진행' },
            { op: 'create', name: 'C', status: '대기' },
          ]) {
            const thread = command?.op ?? 'note';
            const preview = await add(thread, command ? 'task' : 'preview', command);
            assert(await processEvent(preview));
            assert(await respond(preview));
            const before = [writes, posts];
            for (const type of ['extra', 'offline', 'initial']) {
              const id = await add(thread, 'approve');
              if (type === 'initial') denied = true;
              else fault = type;
              const result = await processEvent(id);
              assert.equal(fault, null);
              assert.equal(writes, before[0], thread + ' ' + type);
              assert.equal(result, false);
              members.members = ['UBOT', 'ULAB'];
              denied = false;
              assert.equal(await processEvent(id), false);
              assert.equal(await respond(id), false);
              assert.deepEqual([writes, posts], before);
              assert.equal(
                (
                  await pool.query(
                    'select 1 from inbox where id=$1 and suppressed_at is not null and sending is null',
                    [id],
                  )
                ).rowCount,
                1,
              );
              assert.equal((await pool.query('select writes from bot_now')).rows[0].writes, '0');
            }
            const fresh = await add(thread, 'approve');
            assert(await processEvent(fresh));
            assert(await respond(fresh));
            assert.deepEqual([writes, posts], [before[0] + 1, before[1] + 1]);
            assert.match(
              (await pool.query('select reply from inbox where id=$1', [fresh])).rows[0].reply,
              /재조회 확인/,
            );
          }
          console.log(
            'blocked 9, replay writes and posts 0, fresh writes',
            writes,
            'total posts',
            posts,
          );
        } finally {
          await api.pool.end();
        }
      },
      new URL('../team/schema.sql', import.meta.url),
    );
  },
);
