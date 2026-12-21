import assert from 'node:assert/strict';
import test from 'node:test';
import { available } from '../experiments/8/cluster.mjs';
import { keys } from '../experiments/50/search.mjs';
import {
  experiment,
  sourceIds,
  inputs,
  search,
  collect,
  interrupt,
  index,
  documents,
} from '../experiments/211/search.mjs';

test('고정 입력 여섯 건은 서로 다른 페이지의 출처와 연결된다', () => {
  assert.equal(new Set(sourceIds).size, 6);
  const notes = documents();
  assert.deepEqual(
    sourceIds.map((id) => Math.floor(notes.findIndex((n) => n.id === id) / 20)),
    [0, 1, 2, 3, 4, 5],
  );
  assert.equal(notes.length, 120);
  assert.equal(new Set(index().map((e) => e.id)).size, 120);
});

test(
  '늦은 검색과 철회 후 재조회, 불완전한 색인에서 이전 근거가 남지 않는다',
  { skip: !available },
  () =>
    experiment(async (lab) => {
      async function answer(request) {
        return (await lab.pool.query('select * from lab50.answer($1,$2,$3,$4)', keys(request)))
          .rows[0];
      }
      const none = { status: 'unknown', source: null, revision: null, quote: null };
      const old = inputs('prior');
      assert.deepEqual(await search(lab, 'prior'), Array(6).fill(true));
      assert.equal((await answer(old[0])).source, 'D001');
      assert.deepEqual(await answer({ ...old[0], actor: old[2].actor }), none);
      assert.deepEqual(await answer({ ...old[2], thread: old[0].thread }), none);
      await interrupt(lab);
      assert.deepEqual(await answer(inputs('late')[2]), none);
      assert.deepEqual(await answer(old[0]), none);
      assert.equal(await collect(lab.pool, true), 'ready');
      assert.deepEqual(await search(lab, 'partial', index().slice(0, -1)), Array(6).fill(false));
      assert.deepEqual(await search(lab, 'fresh'), [false, true, true, true, true, true]);
      for (const [i, r] of inputs('fresh').entries()) {
        assert.deepEqual(await answer(old[i]), none);
        assert.deepEqual(await answer(inputs('partial')[i]), none);
        const row = await answer(r);
        if (i === 0) assert.deepEqual(row, none);
        else
          assert.deepEqual(row, {
            status: 'verified',
            source: sourceIds[i],
            revision: 1,
            quote: i % 2 ? 'B → 진행' : 'A → 진행',
          });
      }
    }),
);
