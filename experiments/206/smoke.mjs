import assert from 'node:assert/strict';
import { cluster } from '../8/cluster.mjs';
import { importFlow } from '../support/n8n.mjs';
import { schema, batch } from '../203/batch.mjs';
import { install, empty, seed, pages, start, advance, counts, flow } from './cursor.mjs';

// Stop after #203's first node has actually read the withdrawal.
await cluster(async (lab) => {
  let db = lab.pool;
  await db.query(schema());
  const all = pages()
    .slice(0, 6)
    .flatMap((p) => p.body.results);
  const publish = () =>
    db.query("select lab16.finish_read(lab16.begin_read('manual'),$1)", [JSON.stringify(all)]);
  await publish();
  const one = pages(true)[0].body.results;
  await db.query(
    'insert into lab16.source select * from jsonb_to_recordset($1) as n(id text,revision integer,confirmed boolean,decision text)',
    [JSON.stringify(one)],
  );
  const t = (await db.query("select lab16.begin_read('manual') as ticket")).rows[0].ticket;
  const sql = batch().nodes.find((n) => n.id === 'part0').parameters.query;
  const {
    rows: [first],
  } = await db.query(sql, [t, '[]']);
  assert.deepEqual(first.pages, one);
  db = await lab.restart();
  await publish();
  assert.deepEqual(await counts(db), [120, 120]);
  console.log('original stopped after page one, old citations 120');
}, empty);

await cluster(async (lab) => {
  let db = lab.pool;
  await db.query(install());
  const f = flow();
  const run = await importFlow(lab, f, 'NoteCursorLab206');
  async function check(rows, expected, steps, total, citations) {
    await seed(db, rows);
    const execution = run();
    const read = (id) =>
      execution.runData[f.nodes.find((n) => n.id === id).name][0].data.main[0][0].json;
    const { ticket } = read('begin');
    for (let i = 1; i <= 12; i++)
      assert.deepEqual(read('read' + i), { ticket, outcome: i < steps ? 'next' : expected });
    assert.deepEqual(await counts(db), [total, citations]);
    console.log(expected, steps, total, citations);
  }
  await check(pages(), 'ready', 12, 120, 120);
  await seed(db, pages(true));
  const t = await start(db);
  assert.equal(await advance(db, t, 1), 'next');
  db = await lab.restart();
  assert.deepEqual(await counts(db), [120, 0]);
  await check(pages(), 'stale', 12, 120, 0);
  const repeat = pages(true);
  repeat[2].body.next_cursor = 'p1';
  await check(repeat, 'cursor', 3, 120, 0);
  const changed = pages();
  changed[6] = pages(true)[6];
  await check(changed, 'changed', 12, 120, 0);
  await check(pages(true), 'ready', 12, 121, 119);
  await check(pages(true), 'ready', 12, 121, 119);
}, empty);
