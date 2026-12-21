import test from 'node:test';
import assert from 'node:assert/strict';
import { cluster, available } from '../experiments/8/cluster.mjs';
import { batch, schema } from '../experiments/203/batch.mjs';

test('여섯 구간이 모두 같은 수집 번호를 전달하고 활성화하지 않는다', () => {
  const f = batch();
  assert.equal(f.active, false);
  const reads = f.nodes.filter((n) => n.id.startsWith('part'));
  assert.equal(reads.length, 6);
  for (const [i, n] of reads.entries()) {
    assert.equal(
      f.connections[n.name].main[0][0].node,
      reads[i + 1]?.name ?? f.nodes.find((x) => x.id === 'save').name,
    );
    assert.match(n.parameters.query, /\$1::text as ticket/);
  }
  assert.throws(() => schema('select 1'));
});

test(
  '마지막 문서 대신 같은 수의 중복 문서나 범위 밖 문서가 와도 이력을 공개하지 않는다',
  { skip: !available },
  () =>
    cluster(
      async ({ pool }) => {
        await pool.query(schema());
        const { rows } = await pool.query(
          "select source as id,1 as revision,true as confirmed,task||' → 진행' as decision from lab16.target order by source",
        );
        const finish = async (pages) => {
          const {
            rows: [{ ticket }],
          } = await pool.query("select lab16.begin_read('manual') as ticket");
          return (
            await pool.query('select lab16.finish_read($1,$2) as outcome', [
              ticket,
              JSON.stringify(pages),
            ])
          ).rows[0].outcome;
        };
        assert.equal(rows.length, 120);
        assert.equal(await finish(rows), 'ready');
        for (const id of ['D002', 'D121']) {
          const changed = structuredClone(rows);
          changed[119].id = id;
          assert.equal(await finish(changed), 'invalid');
          assert.equal((await pool.query('select 1 from lab16.citable')).rowCount, 0);
        }
        assert.equal(await finish(rows), 'ready');
        assert.equal((await pool.query('select 1 from lab16.history')).rowCount, 120);
      },
      new URL('../experiments/203/empty.sql', import.meta.url),
    ),
);
