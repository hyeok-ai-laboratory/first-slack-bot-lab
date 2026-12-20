import test from 'node:test';
import assert from 'node:assert/strict';
import { available } from '../experiments/8/cluster.mjs';
import { refresh } from '../experiments/18/setup.mjs';
import { pages, index, withdrawn } from '../experiments/48/sample.mjs';
import { search } from '../experiments/48/search.mjs';
import { isolated, ask, requests, keys } from '../experiments/50/search.mjs';
import flow from '../workflows/thread-search.json' with { type: 'json' };

const sql = flow.nodes[2].parameters.query;
const answer = async (db, r) => (await db.query(sql, keys(r))).rows;
const hidden = [{ status: 'unknown', source: null, revision: null, quote: null }];
const expected = (n) => [
  { status: 'verified', source: n.id, revision: n.revision, quote: n.decision },
];

test('질문별 검색 격리와 수집 상태 확인', { skip: !available }, async (t) =>
  isolated(async (lab) => {
    const { pool } = lab;
    const [a, b] = requests;
    await t.test('공용 최신 결과와 달리 동시 요청 여섯 건을 구분한다', async () => {
      await search(lab, () => index, [1, 0]);
      await search(lab, () => index, [0, 1]);
      const shared = (await pool.query('select * from lab48.answer')).rows;
      assert.deepEqual(shared, expected(pages[1]));
      assert.notDeepEqual(shared, expected(pages[0]));
      const matches = await Promise.all(
        requests.map((q, i) => ask(lab, q, i % 2 ? [0, 1] : [1, 0])),
      );
      assert.deepEqual(matches, Array(6).fill(true));
      for (const [i, r] of requests.entries())
        assert.deepEqual(await answer(pool, r), expected(pages[i % 2]));
    });
    await t.test('이벤트 재사용과 다른 채널·질문자·스레드·제안의 인용을 거부한다', async () => {
      for (const patch of [
        { event: b.event },
        { channel: 'OTHER' },
        { actor: b.actor },
        { thread: b.thread },
        { actor: null },
      ]) {
        assert.deepEqual(await answer(pool, { ...a, ...patch }), hidden);
      }
      assert.equal(await ask(lab, { ...b, event: a.event }, [0, 1]), false);
      assert.deepEqual(await answer(pool, a), expected(pages[0]));
      const other = { ...a, event: 'EvDifferent' };
      assert.equal(await ask(lab, other, [0, 1]), false);
      assert.deepEqual(await answer(pool, other), hidden);
      const repeat = { ...a, event: 'EvConcurrent' };
      const attempts = await Promise.all(Array.from({ length: 6 }, () => ask(lab, repeat, [1, 0])));
      assert.equal(attempts.filter(Boolean).length, 1);
      await pool.query("update lab50.root set quote='changed' where thread=$1", [b.thread]);
      assert.deepEqual(await answer(pool, b), hidden);
    });
    await t.test('조회 역할이 공용 결과나 전체 질문을 직접 읽지 못한다', async () => {
      const c = await pool.connect();
      try {
        await c.query('set role workflow');
        assert.deepEqual(await answer(c, a), expected(pages[0]));
        for (const table of ['lab48.answer', 'lab50.question', 'lab50.root', 'lab16.citable'])
          await assert.rejects(c.query('select * from ' + table), { code: '42501' });
      } finally {
        c.release(true);
      }
    });
    await t.test(
      '재시작 후 중복을 막고 수집 중 철회한 근거를 늦은 검색이 되살리지 않는다',
      async () => {
        const db = await lab.restart();
        const resumed = { ...lab, pool: db };
        assert.deepEqual(await answer(db, a), expected(pages[0]));
        assert.equal(await ask(resumed, a, [1, 0]), false);
        const late = { ...a, event: 'EvLate' };
        assert.equal(
          await ask(resumed, late, [1, 0], async () => {
            assert.equal(await refresh(db, withdrawn), 'ready');
            return index;
          }),
          false,
        );
        assert.deepEqual(await answer(db, a), hidden);
        assert.deepEqual(await answer(db, late), hidden);
        assert.deepEqual(await answer(db, requests[3]), hidden);
        const fresh = { ...requests[3], event: 'EvFresh' };
        assert.equal(await ask(resumed, fresh, [0, 1]), true);
        assert.deepEqual(await answer(db, fresh), expected(pages[1]));
      },
    );
  }),
);
