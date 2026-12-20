import assert from 'node:assert/strict';
import test from 'node:test';
import { available } from '../experiments/8/cluster.mjs';
import { refresh } from '../experiments/18/setup.mjs';
import { withSearch, rank, search } from '../experiments/48/search.mjs';
import { pages, index, withdrawn } from '../experiments/48/sample.mjs';
import flow from '../workflows/verified-vector.json' with { type: 'json' };

const query = flow.nodes[1].parameters.query;
const empty = { status: 'unknown', source: null, revision: null, quote: null };
const verified = (n) => ({
  status: 'verified',
  source: n.id,
  revision: n.revision,
  quote: n.decision,
});

test('pgvector 검색과 최신 확정 인용 대조', { skip: !available }, async (t) =>
  withSearch(async (lab) => {
    const { pool, engine } = lab;
    const check = async (expected) => assert.deepEqual((await pool.query(query)).rows, [expected]);
    const [a, b] = pages;
    const [, , va, vb] = index;

    await t.test('가장 가까운 두 건은 범위 밖과 구버전이다. 현재 버전만 허용한다', async () => {
      const baseline = await engine.query(
        `select ordinality::int as i from jsonb_array_elements_text($1::jsonb) with ordinality order by value::vector(2) <=> '[1,0]'::vector,ordinality limit 2`,
        [JSON.stringify(index.map((row) => row.embedding))],
      );
      assert.deepEqual(baseline.rows, [{ i: 1 }, { i: 2 }]);
      assert.deepEqual(await rank(engine, pages, index, [1, 0]), a);
      assert.deepEqual(await rank(engine, pages, index, [0, 1]), b);
      for (const candidates of [
        [va],
        [va, va, vb],
        [{ ...va, decision: 'A → 완료' }, vb],
        [{ ...va, embedding: [0, 0] }, vb],
      ]) {
        assert.equal(await rank(engine, pages, candidates, [1, 0]), null);
      }
    });
    await t.test('유사도 부족과 높은 유사도의 동점 및 근소한 차이를 모두 거부한다', async () => {
      for (const q of [[-1, 0], [0, 0], [1], [Infinity, 1], [0, NaN]])
        assert.equal(await rank(engine, pages, index, q), null);
      for (const embedding of [va.embedding, [1, 0.15]])
        assert.equal(await rank(engine, pages, [va, { ...vb, embedding }], [1, 0]), null);
    });
    await t.test('최신 시도만 남기고 검색 오류나 수집 중에는 과거 답변을 숨긴다', async () => {
      await check(empty);
      assert.equal(await refresh(pool, pages), 'ready');
      await search(lab, async () => {
        await search(lab, () => index, [0, 1]);
        return index;
      }, [1, 0]);
      await check(verified(b));
      await assert.rejects(
        search(lab, async () => {
          throw Error('index unavailable');
        }, [1, 0]),
        /index unavailable/,
      );
      await check(empty);
      await search(lab, () => index, [1, 0]);
      await check(verified(a));
      await pool.query("select lab16.begin_read('manual')");
      await check(empty);
      assert.equal(await refresh(pool, pages), 'ready');
      await check(empty);
    });
    await t.test(
      '늦은 결과로 철회된 결정을 복구할 수 없고 새 질문에는 최신 확정본만 보인다',
      async () => {
        await search(lab, async () => {
          await refresh(pool, withdrawn);
          return index;
        }, [1, 0]);
        await check(empty);
        await search(lab, () => index, [1, 0]);
        await check(empty);
        await search(lab, () => index, [0, 1]);
        await check(verified(b));
        const c = await pool.connect();
        try {
          await c.query('set role workflow');
          assert.deepEqual((await c.query(query)).rows, [verified(b)]);
          for (const sql of [
            'select * from lab16.citable',
            'select * from lab48.search',
            'delete from lab48.search',
          ])
            await assert.rejects(c.query(sql), { code: '42501' });
        } finally {
          c.release(true);
        }
      },
    );
  }),
);
