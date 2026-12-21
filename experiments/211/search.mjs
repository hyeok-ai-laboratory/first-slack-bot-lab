import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite/vector';
import { cluster } from '../8/cluster.mjs';
import { ask, requests } from '../50/search.mjs';
import { empty, install, pages, seed, start, advance } from '../206/cursor.mjs';

export const sourceIds = requests.map(
  (_, i) => 'D' + String(1 + i * 20 + (i % 2)).padStart(3, '0'),
);
export const inputs = (prefix) => requests.map((r) => ({ ...r, event: prefix + r.event }));
export function documents(withdraw = false) {
  return pages(withdraw)
    .slice(0, 6)
    .flatMap((p) => p.body.results);
}
function point(i) {
  const angle = (i * Math.PI) / 3;
  return [Math.cos(angle), Math.sin(angle)];
}
export function index() {
  return documents().map((note) => {
    const i = sourceIds.indexOf(note.id);
    return { ...note, scope: 'lab', embedding: point(i < 0 ? 0.5 : i) };
  });
}
export async function search(lab, prefix, rows = index()) {
  return Promise.all(inputs(prefix).map((r, i) => ask(lab, r, point(i), () => rows)));
}
export async function collect(db, withdraw) {
  await seed(db, pages(withdraw));
  const t = await start(db);
  for (let i = 1; i < 12; i++) assert.equal(await advance(db, t, i), 'next');
  return advance(db, t, 12);
}
export async function interrupt(lab) {
  await seed(lab.pool, pages(true));
  const late = inputs('late')[2];
  const result = await ask(lab, late, point(2), async () => {
    const t = await start(lab.pool);
    assert.equal(await advance(lab.pool, t, 1), 'next');
    return index();
  });
  assert.equal(result, false);
}

export async function experiment(run) {
  const engine = new PGlite({ extensions: { vector } });
  try {
    await engine.exec('create extension vector');
    await cluster(async (lab) => {
      const db = lab.pool;
      await db.query(install());
      for (const path of ['../48/answer.sql', '../50/thread.sql'])
        await db.query(readFileSync(new URL(path, import.meta.url), 'utf8'));
      assert.equal(await collect(db, false), 'ready');
      for (const [i, r] of requests.entries()) {
        const bound = await db.query(
          'insert into lab50.root(channel,thread,actor,source,revision,quote) select $1,$2,$3,id,revision,decision from lab16.citable where id=$4',
          [r.channel, r.thread, r.actor, sourceIds[i]],
        );
        assert.equal(bound.rowCount, 1);
      }
      await run({ ...lab, engine });
    }, empty);
  } finally {
    await engine.close();
  }
}
