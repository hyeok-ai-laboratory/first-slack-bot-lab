import assert from 'node:assert/strict';
import test from 'node:test';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { WebSocketServer } from 'ws';
import { socketHealth } from '../team/health.mjs';
import { available, cluster } from '../experiments/8/cluster.mjs';
import { fixtures } from '../experiments/10/mention.mjs';

const schema = new URL('../team/schema.sql', import.meta.url);
const read = async (pool) =>
  (
    await pool.query(
      'select connected,generation::int,observed,boot=pg_postmaster_start_time() as fresh from socket_health',
    )
  ).rows[0];

test('느린 저장 중 연결 교체와 늦은 종료를 처리하고 갱신 요청을 합친다', async () => {
  const calls = [];
  const first = Promise.withResolvers();
  const health = socketHealth({
    async query(sql, args) {
      calls.push(args);
      if (calls.length === 1) await first.promise;
      return { rows: [{ generation: calls.length }] };
    },
  });
  const old = health.open();
  old.hello();
  const next = health.open();
  next.hello();
  old.close();
  for (let i = 0; i < 50; i++) health.refresh();
  assert.deepEqual(calls, [[false]]);
  first.resolve();
  await health.refresh();
  assert.deepEqual(calls, [[false], [true]]);
  await next.close();
  next.hello();
  old.hello();
  assert.deepEqual(calls.at(-1), [false, 2]);
});

test(
  '재기동 이후 상태를 다시 기록하고 이전 관찰자는 새 연결에 덮어쓰지 않는다',
  { skip: !available },
  () =>
    cluster(async ({ pool, restart }) => {
      const db = { query: (...a) => pool.query(...a) };
      const health = socketHealth(db);
      const session = health.open();
      await session.hello();
      assert.equal((await read(pool)).connected, true);
      pool = await restart();
      assert.equal((await read(pool)).fresh, false);
      await health.refresh();
      assert.equal((await read(pool)).fresh, true);
      const newer = socketHealth(db);
      const next = newer.open();
      await next.hello();
      await session.close();
      assert.equal((await read(pool)).connected, true);
      assert.equal((await read(pool)).generation, 2);
      await next.close();
      assert.equal((await read(pool)).connected, false);
    }, schema),
);

test(
  '실제 루프백 WebSocket에서 hello와 재연결 및 관찰 실패 중 이벤트 ACK 확인',
  { skip: !available },
  async (t) => {
    const saved = process.env.LAB_MOCK;
    process.env.LAB_MOCK = '1';
    t.after(() => {
      if (saved === undefined) delete process.env.LAB_MOCK;
      else process.env.LAB_MOCK = saved;
    });
    const api = await import('../team/api.mjs');
    const { listen } = await import('../team/socket.mjs');
    const server = new WebSocketServer({ host: '127.0.0.1', port: 0 });
    await once(server, 'listening');
    const {
      events: [root, reply],
    } = fixtures();
    t.mock.method(globalThis, 'fetch', async (url) => {
      const u = new URL(url);
      assert.equal(u.origin, 'http://fixture:8080');
      if (u.pathname === '/auth.test')
        return Response.json({ ok: true, user_id: 'ULABBOT', team_id: root.team_id });
      assert.equal(u.pathname, '/apps.connections.open');
      return Response.json({ ok: true, url: 'ws://127.0.0.1:' + server.address().port });
    });
    const hello = JSON.stringify({ type: 'hello', connection_info: { app_id: root.api_app_id } });
    const until = async (test, attempts = 200) => {
      for (let i = 0; i < attempts; i++) {
        if (await test()) return;
        await delay(25);
      }
      assert.fail('상태 전환 시간 초과');
    };
    const connection = () => once(server, 'connection', { signal: AbortSignal.timeout(9000) });
    try {
      await cluster(async ({ pool, config }) => {
        Object.assign(api.pool.options, config);
        const first = connection();
        const stop = await listen(() => {});
        try {
          const [ws] = await first;
          await until(async () => (await read(pool))?.connected === false);
          ws.send(hello);
          await until(async () => (await read(pool))?.connected);
          const second = connection();
          ws.terminate();
          await until(async () => !(await read(pool)).connected);
          const [resumed] = await second;
          await until(async () => (await read(pool)).generation === 2);
          assert.equal((await read(pool)).connected, false);
          await pool.query('alter table socket_health rename to unavailable');
          const warned = t.mock.method(console, 'warn', () => {});
          resumed.send(hello);
          await until(() =>
            warned.mock.calls.some((c) => c.arguments[0] === 'Socket observation unavailable'),
          );
          const ack = once(resumed, 'message', { signal: AbortSignal.timeout(5000) });
          resumed.send(
            JSON.stringify({
              type: 'events_api',
              envelope_id: 'EnvLab',
              payload: { ...reply, event: { ...reply.event, text: '<@ULABBOT> 승인' } },
            }),
          );
          assert.equal(JSON.parse((await ack)[0]).envelope_id, 'EnvLab');
          assert.equal(
            (await pool.query("select 1 from inbox where intent='approve'")).rowCount,
            1,
          );
          await pool.query('alter table unavailable rename to socket_health');
          // No second hello. Only the periodic refresh can restore the state.
          await until(async () => (await read(pool)).connected, 600);
        } finally {
          await stop();
        }
        await until(async () => !(await read(pool)).connected);
      }, schema);
    } finally {
      for (const ws of server.clients) ws.terminate();
      server.close();
      await api.pool.end();
    }
  },
);

test('수신기 종료는 지연된 첫 관찰을 마친 뒤 새 수신기에 제어권을 넘긴다', async (t) => {
  const saved = process.env.LAB_MOCK;
  process.env.LAB_MOCK = '1';
  t.after(() => {
    if (saved === undefined) delete process.env.LAB_MOCK;
    else process.env.LAB_MOCK = saved;
  });
  const api = await import('../team/api.mjs');
  const { listen } = await import('../team/socket.mjs');
  const gate = Promise.withResolvers();
  let inserts = 0;
  const writes = [];
  t.mock.method(globalThis, 'fetch', async (url) => {
    if (new URL(url).pathname === '/auth.test')
      return Response.json({ ok: true, user_id: 'ULABBOT', team_id: 'TLABONLY' });
    throw Error('offline');
  });
  t.mock.method(api.pool, 'query', async (sql, args) => {
    if (sql.includes('insert into socket_health')) {
      const n = ++inserts;
      if (n === 1) await gate.promise;
      writes.push(n);
      return { rows: [{ generation: n }] };
    }
    return { rows: [] };
  });
  const stop = await listen(() => {});
  const stopped = stop().then(() => writes.push('stopped'));
  await delay(20);
  gate.resolve();
  await stopped;
  const next = await listen(() => {});
  await next();
  assert.deepEqual(writes, [1, 'stopped', 2]);
});
