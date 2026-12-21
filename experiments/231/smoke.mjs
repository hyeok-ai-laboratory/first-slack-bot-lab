import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { cluster } from '../8/cluster.mjs';
import { empty } from '../206/cursor.mjs';
import { check } from './check.mjs';

async function version(sha) {
  const dir = mkdtempSync(join(tmpdir(), 'rollback-'));
  const read = (file) =>
    execFileSync('git', ['--no-replace-objects', 'cat-file', 'blob', sha + ':team/' + file], {
      encoding: 'utf8',
    });
  try {
    for (const file of ['calendar.mjs', 'schedule.mjs'])
      writeFileSync(join(dir, file), read(file), { flag: 'wx' });
    const { scheduleCommand } = await import(pathToFileURL(join(dir, 'calendar.mjs')));
    const { enqueueDue, validAlert } = await import(pathToFileURL(join(dir, 'schedule.mjs')));
    return { scheduleCommand, enqueueDue, validAlert, schema: read('schema.sql') };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
const old = await version('745937182fecc45d25d869506c5a520644d11aa3');
const current = await version('6576ae44e5449f57af8b2717936ca438187e65df');
const scope = 'fixture-old';
const snapshot = async (db) =>
  (await db.query('select row_to_json(r) from reservations r order by id')).rows.concat(
    (await db.query('select row_to_json(i) from inbox i order by id')).rows,
  );
await cluster(async (lab) => {
  let db = lab.pool;
  await db.query(old.schema);
  assert.equal(old.scheduleCommand('3초 뒤 점검 알림줘', Date.now()).audience, 'personal');
  const add = async (audience, where = scope) =>
    db.query(
      "insert into reservations(scope,actor,thread,kind,title,due,every_days,audience) values ($1,'UTEST','t','알림','가상',now()-interval '1 minute',0,$2)",
      [where, audience],
    );
  await add('personal');
  await old.enqueueDue(db, scope);
  await add('personal');
  await add('channel');
  await add('personal', 'unrelated');
  await db.query(current.schema);
  await add('channel', 'fixture-current');
  await current.enqueueDue(db, 'fixture-current', true);
  assert.equal((await check(db, 'fixture-current')).status, 'none-observed');
  assert.equal((await check(db, scope)).status, 'blocked');
  console.log('current scope none-observed, previous scope blocked');
  const count = async (v) => {
    const { rows } = await db.query(
      "select * from inbox where scope=$1 and intent='notify' and command->>'audience'='personal'",
      [scope],
    );
    let n = 0;
    for (const row of rows) if (await v.validAlert(db, row, true)) n++;
    return n;
  };
  await current.enqueueDue(db, scope, true);
  assert.equal(await count(current), 0);
  console.log('channel-only eligible personal', 0);
  db = await lab.restart();
  const beforeSchema = await check(db, scope);
  assert.equal(beforeSchema.status, 'blocked');
  await db.query(old.schema);
  const before = await snapshot(db);
  const audit = await check(db, scope);
  assert.deepEqual(audit, beforeSchema);
  assert.deepEqual(audit, {
    status: 'blocked',
    active: 1,
    pending: 0,
    queued: 1,
    uncertain: 0,
    review: 0,
  });
  assert.deepEqual(await snapshot(db), before);
  console.log(
    'before rollback',
    audit.status,
    'active',
    audit.active,
    'queued',
    audit.queued,
    'changed rows 0',
  );
  // Comparison only. No receiver or delivery code is loaded.
  await old.enqueueDue(db, scope);
  assert.equal(await count(old), 2);
  assert.equal((await check(db, scope)).queued, 2);
  console.log('original eligible personal', 2, 'messages sent', 0);
}, empty);
