import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { available } from '../experiments/8/cluster.mjs';
import { documents, integrated, refresh } from '../experiments/18/setup.mjs';
import flow from '../workflows/guarded-approval.json' with { type: 'json' };
const [start, approve, receipt] = flow.nodes;
const act = async (db) => (await db.query(approve.parameters.query)).rows[0].outcome;
const read = async (db) => (await db.query(receipt.parameters.query)).rows[0];
const revoked = [{ ...documents[0], revision: 2, confirmed: false }, documents[1]];
function scenario(name, run) {
  test(name, { skip: !available }, () => integrated(run));
}

test('수동 승인 뒤 별도 노드에서 업무 상태를 확인한다', () => {
  assert.equal(flow.active, false);
  assert.equal(flow.connections[start.name].main[0][0].node, approve.name);
  assert.equal(flow.connections[approve.name].main[0][0].node, receipt.name);
  assert.match(approve.parameters.query, /lab18\.approve/);
  assert.match(receipt.parameters.query, /lab8\.receipt/);
});

scenario('기존 승인 함수는 복사본으로 반영하지만 통합 경로는 철회를 확인한다', async ({ pool }) => {
  await refresh(pool);
  await refresh(pool, revoked);
  const c = await pool.connect();
  try {
    await c.query('begin');
    assert.equal(
      (await c.query("select lab8.decide('A','reviewer','A','approve') as result")).rows[0].result,
      'applied',
    );
    await c.query('rollback');
  } finally {
    c.release();
  }
  assert.equal(await act(pool), 'stale');
  assert.equal(await act(pool), 'already_stale');
  assert.deepEqual(await read(pool), {
    state: 'stale',
    status: '대기',
    revision: 1,
    verified: false,
  });
});

scenario('승인 역할로 수집을 조작하거나 원래 승인 함수를 직접 실행할 수 없다', async ({ pool }) => {
  const c = await pool.connect();
  try {
    await c.query('set role workflow');
    for (const q of [
      "select lab8.decide('A','reviewer','A','approve')",
      "select lab16.begin_read('manual')",
      "update lab8.task set status='완료'",
    ])
      await assert.rejects(c.query(q), { code: '42501' });
    for (const args of [
      ['other', 'A'],
      ['reviewer', 'B'],
      [null, 'A'],
    ])
      assert.equal(
        (await c.query("select lab18.approve('A',$1,$2) as result", args)).rows[0].result,
        'denied',
      );
    await c.query('set role collector');
    await assert.rejects(act(c), { code: '42501' });
  } finally {
    c.release(true);
  }
});

scenario(
  '수집 중과 일부 누락 시 대기하고 복구 뒤 6개 승인에서 한 번만 쓴다',
  async ({ pool, restart }) => {
    await refresh(pool);
    await pool.query("select lab16.begin_read('manual')");
    assert.equal(await act(pool), 'awaiting_sync');
    await refresh(pool, [documents[0]]);
    assert.equal(await act(pool), 'awaiting_sync');
    assert.equal((await read(pool)).revision, 1);
    await refresh(pool);
    const attempts = await Promise.all(Array.from({ length: 6 }, () => act(pool)));
    assert.equal(attempts.filter((x) => x === 'applied').length, 1);
    assert.equal(attempts.filter((x) => x === 'already_applied').length, 5);
    const db = await restart();
    assert.deepEqual(await read(db), {
      state: 'applied',
      status: '진행',
      revision: 2,
      verified: true,
    });
  },
);

scenario('수집 커밋을 기다린 승인은 새 철회 상태를 사용한다', async ({ pool }) => {
  await refresh(pool);
  const writer = await pool.connect(),
    reader = await pool.connect();
  let pending;
  try {
    await writer.query('begin');
    await refresh(writer, revoked);
    pending = act(reader);
    let blocked = false;
    for (let i = 0; i < 100; i++) {
      const r = await pool.query('select $1::int=any(pg_blocking_pids($2)) as blocked', [
        writer.processID,
        reader.processID,
      ]);
      if (r.rows[0].blocked) {
        blocked = true;
        break;
      }
      await wait(10);
    }
    assert.ok(blocked);
    await writer.query('commit');
    assert.equal(await pending, 'stale');
    assert.equal((await read(pool)).revision, 1);
  } finally {
    await writer.query('rollback');
    await pending?.catch(() => {});
    writer.release();
    reader.release();
  }
});

scenario('승인이 잠금을 먼저 잡으면 업무 커밋 전까지 다음 수집이 대기한다', async ({ pool }) => {
  await refresh(pool);
  const c = await pool.connect();
  try {
    await c.query('begin');
    assert.equal(await act(c), 'applied');
    const collector = await pool.connect();
    try {
      await collector.query("set lock_timeout='200ms'");
      await assert.rejects(collector.query("select lab16.begin_read('scheduled')"), {
        code: '55P03',
      });
    } finally {
      collector.release(true);
    }
    await c.query('commit');
  } finally {
    await c.query('rollback');
    c.release();
  }
  assert.equal(await refresh(pool, revoked), 'ready');
  assert.equal(await act(pool), 'already_applied');
  assert.equal((await read(pool)).revision, 2);
});

scenario('확정 문구가 같아도 새 버전이면 이전 제안을 적용하지 않는다', async ({ pool }) => {
  await refresh(pool, [{ ...documents[0], revision: 2 }, documents[1]]);
  assert.equal(await act(pool), 'stale');
  assert.equal((await read(pool)).revision, 1);
});
