import assert from 'node:assert/strict';
import test from 'node:test';
import { cluster, available } from '../experiments/8/cluster.mjs';
import {
  install,
  empty,
  seed,
  pages,
  start,
  advance,
  counts,
  flow,
} from '../experiments/206/cursor.mjs';

function scenario(label, body) {
  test(label, { skip: !available }, () =>
    cluster(async (lab) => {
      const db = lab.pool;
      await db.query(install());
      async function collect(rows) {
        await seed(db, rows);
        const t = await start(db);
        for (let i = 1; i <= 12; i++) {
          const result = await advance(db, t, i);
          if (result !== 'next') return [result, i];
        }
        throw Error('unfinished');
      }
      await body(db, collect, lab);
    }, empty),
  );
}
test('수집 번호만 다음 조회로 넘기고 고정된 횟수로 종료한다', () => {
  const f = flow();
  assert.equal(f.active, false);
  assert.equal(f.nodes.length, 14);
  for (const n of f.nodes.slice(2))
    assert.equal(n.parameters.options.queryReplacement, '={{ [$json.ticket] }}');
});
scenario('유실·커서 순환·끝 표시 오류와 중복 문서에서 인용을 차단한다', async (db, collect) => {
  assert.deepEqual(await collect(pages()), ['ready', 12]);
  for (const [edit, expected, at] of [
    [(p) => p.splice(3, 1), 'invalid', 4],
    [(p) => (p[1].body.next_cursor = 'p1'), 'cursor', 2],
    [(p) => (p[2].body.next_cursor = 'p1'), 'cursor', 3],
    [(p) => (p[2].body.next_cursor = ''), 'cursor', 3],
    [(p) => delete p[5].body.next_cursor, 'cursor', 6],
    [(p) => (p[6].body.has_more = 'true'), 'incomplete', 7],
    [(p) => p[7].body.results.pop(), 'incomplete', 8],
    [(p) => (p[11].body.has_more = true), 'incomplete', 12],
    [(p) => (p[5].body.results[19] = p[0].body.results[0]), 'duplicate', 6],
  ]) {
    const p = pages(true);
    edit(p);
    assert.deepEqual(await collect(p), [expected, at]);
    assert.deepEqual(await counts(db), [120, 0]);
  }
  assert.deepEqual(await collect(pages()), ['stale', 12]);
  assert.deepEqual(await collect(pages(true)), ['ready', 12]);
  assert.deepEqual(await counts(db), [121, 119]);
});
scenario(
  '최초 확인 중단 이후 재시작과 과거 버전 재전송이 철회를 지우지 않는다',
  async (db, collect, lab) => {
    await collect(pages());
    await seed(db, pages(true));
    const t = await start(db);
    assert.equal(await advance(db, t, 1), 'next');
    db = await lab.restart();
    assert.equal(await advance(db, t, 1), 'superseded');
    const next = await start(db);
    assert.equal(await advance(db, t, 2), 'superseded');
    await seed(db, pages());
    for (let i = 1; i <= 12; i++)
      assert.equal(await advance(db, next, i), i === 12 ? 'stale' : 'next');
    assert.deepEqual(await counts(db), [120, 0]);
  },
);
scenario(
  '재확인 때 처음 읽은 철회와 충돌을 기억하고 같은 판으로 복구하지 않는다',
  async (db, collect) => {
    const changed = pages();
    changed[6] = pages(true)[6];
    assert.deepEqual(await collect(changed), ['changed', 12]);
    assert.deepEqual(await collect(pages()), ['stale', 12]);
    const conflict = pages(true);
    conflict[6].body.results[0].confirmed = true;
    assert.deepEqual(await collect(conflict), ['changed', 12]);
    assert.deepEqual(await collect(pages(true)), ['conflict', 12]);
    assert.deepEqual(await counts(db), [0, 0]);
  },
);
scenario('수집 역할로 미검증 결과를 공개하거나 관측 기록을 바꿀 수 없다', async (db) => {
  const { rows } = await db.query(`select
 has_function_privilege('workflow','lab16.finish_read(bigint,jsonb)','execute') as publish,
 has_function_privilege('workflow','lab16.accept_page(bigint,integer,text,jsonb)','execute') as inject,
 has_table_privilege('workflow','lab16.observed','update') as overwrite,
 has_table_privilege('workflow','lab16.responses','update') as edit`);
  assert.deepEqual(rows, [{ publish: false, inject: false, overwrite: false, edit: false }]);
});
