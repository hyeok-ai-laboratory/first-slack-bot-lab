import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { refresh } from '../18/setup.mjs';
import { matchQuestion } from '../50/search.mjs';
import { reader } from '../54/smoke.mjs';
import { importFlow } from '../support/n8n.mjs';
import flow from '../../workflows/lookup-search.json' with { type: 'json' };

export async function verifyBinding({ lab, receive, why, respond, posts, style, pages, vectors }) {
  const { pool } = lab;
  await pool.query(readFileSync(new URL('../150/lookup.sql', import.meta.url), 'utf8'));
  await pool.query(readFileSync(new URL('./bind.sql', import.meta.url), 'utf8'));
  const q = await receive(why);
  assert.equal(
    (await pool.query('select 1 from lab50.root where thread=$1', [q.thread])).rowCount,
    0,
  );
  const run = await importFlow(lab, flow, 'LookupSearch154');
  for (const registered of [1, 0]) {
    const result = run();
    assert.equal(result.lastNodeExecuted, flow.nodes[1].name);
    assert.deepEqual(
      result.runData[result.lastNodeExecuted][0].data.main[0].map((item) => item.json),
      [{ registered }],
    );
  }
  const queue = async () =>
    (
      await pool.query(`select q.event_id,q.ticket from lab50.question q
 join lab54.lookup_requests v on v.id=q.event_id
 join lab16.sync s on s.ticket=q.ticket where not q.matched`)
    ).rows;
  const batch = await queue();
  assert.equal(batch.length, 1);
  assert.equal(batch[0].event_id, q.id);
  assert.equal((await pool.query('select 1 from lab54.pending()')).rowCount, 0);
  assert(await matchQuestion(lab, batch[0], [1, 0], () => vectors));
  const read = await reader(lab);
  assert.deepEqual(read(), [{ id: q.id }]);
  const sent = await Promise.all(Array.from({ length: 6 }, () => respond(q.id)));
  assert.equal(sent.filter(Boolean).length, 1);
  assert.match(posts[1], /변경 사유 미확인/);
  if (style === 'paired') assert.match(posts[1], /일치한 대조 회의록/);
  const late = await receive({ ...why, event_id: 'EvDelayed' });
  assert.equal((await pool.query('select lab154.bind_questions() as n')).rows[0].n, 1);
  const delayed = await queue();
  assert.equal(delayed.length, 1);
  assert.equal(
    await matchQuestion(lab, delayed[0], [1, 0], async () => {
      await refresh(pool, pages);
      return vectors;
    }),
    false,
  );
  assert.equal(await respond(late.id), false);
  assert.deepEqual(await queue(), []);
  assert.equal(posts.length, 2);
  assert.equal(
    (await pool.query('select 1 from proposal union all select 1 from task_requests')).rowCount,
    0,
  );
  console.log(style, 'registered 1 then 0, verified 1/6, late 0, proposals 0');
}
