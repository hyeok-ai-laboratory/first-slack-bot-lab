import test from 'node:test';
import assert from 'node:assert/strict';
import { available, cluster } from '../experiments/8/cluster.mjs';
import flow from '../workflows/note-history.json' with { type: 'json' };

const a = { id: 'A', revision: 1, confirmed: true, decision: 'A → 진행' };
const b = { id: 'B', revision: 2, confirmed: false, decision: 'B → 완료' };
const withdrawn = { ...a, revision: 2, confirmed: false };
const begin = async (db, kind = 'manual') =>
  (await db.query('select lab16.begin_read($1) as ticket', [kind])).rows[0].ticket;
const finish = async (db, ticket, pages) =>
  (await db.query('select lab16.finish_read($1,$2) as result', [ticket, JSON.stringify(pages)]))
    .rows[0].result;
const sync = async (db, pages) => finish(db, await begin(db), pages);
async function check(db, n, citable) {
  assert.equal((await db.query('select * from lab16.history')).rowCount, n);
  assert.deepEqual((await db.query('select * from lab16.citable order by id')).rows, citable);
}
function scenario(title, fn) {
  test(title, { skip: !available }, () =>
    cluster(fn, new URL('../experiments/16/history.sql', import.meta.url)),
  );
}

test('수집 번호를 받은 후 조회하고 두 페이지를 한 번에 검증한다', () => {
  assert.equal(flow.active, false);
  const [trigger, start, read, save] = flow.nodes;
  assert.equal(trigger.type, 'n8n-nodes-base.manualTrigger');
  for (const [from, to] of [
    [trigger, start],
    [start, read],
    [read, save],
  ]) {
    assert.equal(flow.connections[from.name].main[0][0].node, to.name);
    assert.equal(to.type, 'n8n-nodes-base.postgres');
  }
  assert.match(start.parameters.query, /begin_read/);
  assert.match(read.parameters.query, /jsonb_agg/);
  assert.match(save.parameters.query, /finish_read/);
});

scenario(
  '늦게 도착한 정기 수집과 같은 번호 재전송은 확정 철회를 되돌리지 않는다',
  async ({ pool }) => {
    const byArrival = new Map();
    for (const doc of [withdrawn, a]) byArrival.set(doc.id, doc);
    assert.equal(byArrival.get('A').confirmed, true);
    assert.equal(await sync(pool, [a, b]), 'ready');
    const old = await begin(pool, 'scheduled');
    await check(pool, 2, []);
    const fresh = await begin(pool);
    assert.equal(await finish(pool, fresh, [b, withdrawn]), 'ready');
    assert.equal(await finish(pool, old, [a, b]), 'superseded');
    assert.equal(await finish(pool, fresh, [a, b]), 'superseded');
    await check(pool, 3, []);
    assert.equal(await sync(pool, [a, b]), 'stale');
    await check(pool, 3, []);
  },
);

scenario('실패한 페이지와 같은 버전의 충돌은 전체 반영을 차단한다', async ({ pool, restart }) => {
  assert.equal(await sync(pool, [a, b]), 'ready');
  for (const [input, reason] of [
    [[withdrawn], 'incomplete'],
    [[withdrawn, { ...b, confirmed: true }], 'conflict'],
    [[withdrawn, { ...b, decision: 'B → 진행' }], 'conflict'],
    [[a, a], 'invalid'],
    [[a, { ...b, id: 'C' }], 'invalid'],
    [[a, { ...b, confirmed: 'false' }], 'invalid'],
    [[a, { ...b, revision: null }], 'invalid'],
    [[a, { ...b, decision: 'A → 진행' }], 'invalid'],
    [null, 'invalid'],
    [{}, 'invalid'],
    [[], 'incomplete'],
  ]) {
    assert.equal(await sync(pool, input), reason);
    await check(pool, 2, []);
  }
  const pending = await begin(pool, 'scheduled');
  const db = await restart();
  await check(db, 2, []);
  assert.equal(await sync(db, [withdrawn, { ...b, revision: 3 }]), 'ready');
  assert.equal(await finish(db, pending, [a, b]), 'superseded');
  await check(db, 4, []);
});

scenario('6개 수집 경합과 동일 번호 동시 완료에서 각각 하나만 반영한다', async ({ pool }) => {
  const tickets = await Promise.all(
    Array.from({ length: 6 }, (_, i) => begin(pool, i % 2 ? 'scheduled' : 'manual')),
  );
  const outcomes = await Promise.all(tickets.map((t) => finish(pool, t, [a, b])));
  assert.equal(outcomes.filter((x) => x === 'ready').length, 1);
  await check(pool, 2, [a]);
  const ticket = await begin(pool);
  const results = await Promise.all(tickets.map(() => finish(pool, ticket, [a, b])));
  assert.equal(results.filter((x) => x === 'ready').length, 1);
  await check(pool, 2, [a]);
});

scenario(
  '첫 행 저장 뒤 오류가 나면 이력이 롤백되고 워크플로는 직접 수정할 수 없다',
  async ({ pool }) => {
    await pool.query(
      "create function lab16.fail() returns trigger language plpgsql as $$begin raise exception 'synthetic';end;$$;create trigger reject_b before insert on lab16.history for each row when (new.id='B') execute function lab16.fail()",
    );
    const client = await pool.connect();
    try {
      await client.query('set role workflow');
      assert.equal(await sync(client, [a, b]), 'storage_failed');
      await check(pool, 0, []);
      await pool.query('drop trigger reject_b on lab16.history');
      assert.equal(await sync(client, [a, b]), 'ready');
      for (const command of [
        'delete from lab16.history',
        'select * from lab16.history',
        'select * from lab16.observed',
        "update lab16.sync set state='ready'",
        'delete from lab16.source',
      ]) {
        await assert.rejects(client.query(command), { code: '42501' });
      }
    } finally {
      client.release(true);
    }
    await check(pool, 2, [a]);
  },
);

scenario(
  '부분 조회에서 철회를 본 뒤 이전 묶음이 도착해도 인용을 재개하지 않는다',
  async ({ pool, restart }) => {
    assert.equal(await sync(pool, [a, b]), 'ready');
    assert.equal(await sync(pool, [withdrawn]), 'incomplete');
    const db = await restart();
    assert.equal(await sync(db, [a, b]), 'stale');
    await check(db, 2, []);
    assert.equal(await sync(db, [withdrawn, b]), 'ready');
    await check(db, 3, []);
    assert.equal(await sync(db, [{ ...withdrawn, confirmed: true }, b]), 'conflict');
    assert.equal(await sync(db, [withdrawn, b]), 'conflict');
    const restored = { ...a, revision: 3 };
    assert.equal(await sync(db, [restored, b]), 'ready');
    await check(db, 4, [restored]);
  },
);

scenario('이력 삽입 오류 뒤 재시작해도 관측한 철회 버전은 보존된다', async ({ pool, restart }) => {
  assert.equal(await sync(pool, [a, b]), 'ready');
  const nextB = { ...b, revision: 3 };
  await pool.query(
    "create function lab16.fail() returns trigger language plpgsql as $$begin raise exception 'synthetic';end;$$;create trigger reject_b before insert on lab16.history for each row when (new.id='B') execute function lab16.fail()",
  );
  assert.equal(await sync(pool, [withdrawn, nextB]), 'storage_failed');
  await check(pool, 2, []);
  const db = await restart();
  await db.query('drop trigger reject_b on lab16.history');
  assert.equal(await sync(db, [a, b]), 'stale');
  await check(db, 2, []);
  assert.equal(await sync(db, [withdrawn, nextB]), 'ready');
  await check(db, 4, []);
});

scenario(
  '철회 시 결정문을 비워도 과거와 같은 판의 확정은 재기동 뒤 인용하지 않는다',
  async ({ pool, restart }) => {
    assert.equal(await sync(pool, [a, b]), 'ready');
    assert.equal(await sync(pool, [{ ...withdrawn, decision: null }, b]), 'invalid');
    await check(pool, 2, []);
    const db = await restart();
    assert.equal(await sync(db, [a, b]), 'stale');
    await check(db, 2, []);
    assert.equal(await sync(db, [b, { ...a, revision: 2 }]), 'conflict');
    await check(db, 2, []);
    const fresh = { ...a, revision: 3 };
    assert.equal(await sync(db, [fresh, b]), 'ready');
    await check(db, 3, [fresh]);
  },
);

scenario(
  '손상된 최신 버전은 순서와 무관하게 보존하고 잘못된 식별자와 과거 판은 무시한다',
  async ({ pool }) => {
    for (const [i, patch] of [
      { decision: '' },
      { decision: 'B → 진행' },
      { confirmed: 'false' },
      { decision: undefined },
    ].entries()) {
      const current = { ...a, revision: i * 2 + 1 };
      const next = { ...current, revision: current.revision + 1 };
      const invalid = { ...next, ...patch };
      assert.equal(await sync(pool, [current, b]), 'ready');
      for (const bad of [
        { ...invalid, id: 'C' },
        { ...invalid, revision: String(next.revision) },
        { ...invalid, revision: 0 },
      ]) {
        assert.equal(await sync(pool, [bad, b]), 'invalid');
        assert.equal(await sync(pool, [current, b]), 'ready');
      }
      assert.equal(await sync(pool, i % 2 ? [next, invalid] : [invalid, next]), 'invalid');
      assert.equal(await sync(pool, [b, current]), 'stale');
      assert.equal(await sync(pool, [next, b]), 'conflict');
      await check(pool, i + 2, []);
    }
    const fresh = { ...a, revision: 9 };
    assert.equal(await sync(pool, [fresh, b]), 'ready');
    assert.equal(await sync(pool, [{ ...a, decision: null }, b]), 'invalid');
    assert.equal(await sync(pool, [b, fresh]), 'ready');
    await check(pool, 6, [fresh]);
  },
);
