import test from 'node:test';
import assert from 'node:assert/strict';
import { available, cluster } from '../experiments/8/cluster.mjs';
import { sample, ids } from '../experiments/130/fixture.mjs';
import { query, report } from '../team/write-command.mjs';
test(
  '멘션 없이 구성원이 바뀌거나 조회가 실패하면 다음 정상 예약부터 다시 센다',
  { skip: !available },
  async (t) => {
    process.env.LAB_MOCK = '1';
    process.env.LAB_WRITE_CONTROL = '1';
    const api = await import('../team/api.mjs');
    const { scheduledCollection } = await import('../team/approval.mjs');
    const [auth, info, members, , note, task] = sample();
    let duringRead,
      offline = false,
      reads = 0,
      other = 0;
    t.mock.method(globalThis, 'fetch', async (url, opts) => {
      const path = new URL(url).pathname;
      if (path === '/conversations.members' && offline) throw Error('offline');
      const row = {
        '/auth.test': auth,
        '/conversations.info': info,
        '/conversations.members': members,
        ['/pages/' + ids.note]: note,
        ['/pages/' + ids.task]: task,
      }[path];
      if (path.startsWith('/pages/')) reads++;
      if (path === '/pages/' + ids.task) duringRead?.();
      if (!row || opts.method === 'PATCH') other++;
      return Response.json(row);
    });
    await cluster(
      async ({ pool, config }) => {
        Object.assign(api.pool.options, config);
        try {
          await api.init();
          api.cfg.tester = 'ULAB';
          const status = async () =>
            report(Object.values((await pool.query(query('observe 1'))).rows[0])[0], 'observe 1')
              .line;
          assert(await scheduledCollection());
          assert.match(await status(), /collection=ready timely=true samples=1 /);
          members.members.push('UOTHER');
          assert.equal(await scheduledCollection(), false);
          assert.match(await status(), /collection=audience timely=true samples=0 /);
          members.members.pop();
          offline = true;
          assert.equal(await scheduledCollection(), false);
          assert.equal(reads, 2);
          offline = false;
          assert(await scheduledCollection());
          assert.match(await status(), /collection=ready timely=true samples=1 /);
          assert.equal(reads, 4);
          for (const change of ['joined', 'offline']) {
            await pool.query(
              "insert into proposal(scope,thread,actor,snapshot) values($1,$2,'ULAB','{}')",
              [api.cfg.scope, change],
            );
            duringRead = () => {
              if (change === 'joined') members.members.push('UOTHER');
              else offline = true;
            };
            const before = reads;
            assert.equal(await scheduledCollection(), false, change);
            assert.equal(reads, before + 2);
            assert.match(await status(), /collection=audience timely=true samples=0 /);
            const closed = await pool.query(
              "select 1 from proposal where scope=$1 and thread=$2 and state='stale'",
              [api.cfg.scope, change],
            );
            assert.equal(closed.rowCount, 1);
            duringRead = undefined;
            if (change === 'joined') members.members.pop();
            offline = false;
            assert(await scheduledCollection());
            assert.match(await status(), /collection=ready timely=true samples=1 /);
          }
          assert.equal(other, 0);
          assert.equal((await pool.query('select 1 from inbox')).rowCount, 0);
        } finally {
          await api.pool.end();
        }
      },
      new URL('../team/schema.sql', import.meta.url),
    );
  },
);
