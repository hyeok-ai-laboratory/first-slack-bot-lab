import test from 'node:test';
import assert from 'node:assert/strict';
import { cluster, available } from '../experiments/8/cluster.mjs';
import { start, empty, pages, counts } from '../experiments/206/cursor.mjs';
import { build, schema } from '../experiments/210/flow.mjs';

test('페이지마다 같은 로컬 대상에서 조회하고 저장 후 진행 여부를 결정한다', () => {
  const flow = build(31009);
  assert.equal(flow.active, false);
  const all = flow.nodes.filter((n) => n.type === 'n8n-nodes-base.httpRequest');
  assert.equal(all.length, 12);
  for (const [i, node] of all.entries()) {
    assert.equal(node.parameters.url, all[0].parameters.url);
    assert.equal(node.retryOnFail, false);
    const next = (name) => flow.connections[name]?.main[0][0].node;
    assert.equal(next(node.name), 'decode' + (i + 1));
    assert.equal(next('decode' + (i + 1)), 'save' + (i + 1));
    if (i < 11) {
      const gate = next('save' + (i + 1));
      assert.equal(gate, 'continue' + (i + 1));
      assert.equal(next(gate), all[i + 1].name);
    }
  }
});
test(
  '다른 순회, 순서를 건너뛴 응답과 중복 커서를 다음 페이지로 처리하지 않는다',
  { skip: !available },
  () =>
    cluster(async ({ pool }) => {
      await pool.query(schema());
      const first = await start(pool);
      const t = await start(pool);
      async function submit(ticket, step, cursor, body) {
        const {
          rows: [r],
        } = await pool.query('select * from lab16.receive($1,$2,$3)', [
          ticket,
          step,
          JSON.stringify({ cursor, response: body }),
        ]);
        return [r.ticket, r.outcome, r.cursor];
      }
      const rows = pages(true);
      assert.deepEqual(await submit(first, 1, '', rows[0].body), [first, 'superseded', null]);
      assert.deepEqual(await submit(t, 2, 'p1', rows[1].body), [t, 'superseded', null]);
      assert.deepEqual(await submit(t, 1, '', rows[0].body), [t, 'next', 'p1']);
      assert.deepEqual(await submit(t, 1, '', rows[0].body), [t, 'superseded', null]);
      assert.deepEqual(await submit(t, 2, 'p2', rows[1].body), [t, 'superseded', null]);
      assert.deepEqual(await submit(t, 2, 'p1', { results: [] }), [t, 'incomplete', null]);
      assert.deepEqual(await counts(pool), [0, 0]);
      const {
        rows: [r],
      } =
        await pool.query(`select has_function_privilege('workflow','lab16.advance(bigint,integer)','execute') as fixture,
 has_function_privilege('workflow','lab16.accept_page(bigint,integer,text,jsonb)','execute') as direct,
 has_function_privilege('workflow','lab16.receive(bigint,integer,jsonb)','execute') as adapter`);
      assert.deepEqual(r, { fixture: false, direct: false, adapter: true });
    }, empty),
);
