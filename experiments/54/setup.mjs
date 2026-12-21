import { readFileSync } from 'node:fs';
import { ask, isolated, requests } from '../50/search.mjs';
import { pages } from '../48/sample.mjs';

export const edited = '2030-01-01T00:00:00.000Z';
const page = pages[0];
const note = 'c'.repeat(32);
const snapshot = {
  name: page.id,
  quote: page.decision,
  noteTime: edited,
  before: '대기',
  after: '진행',
  taskTime: '1',
};

export async function install(pool, scope, noteId) {
  await pool.query(readFileSync(new URL('./dispatch.sql', import.meta.url), 'utf8'));
  await pool.query('insert into lab54.binding values(true,$1,$2,$3,$4,$5)', [
    scope,
    noteId,
    edited,
    page.id,
    page.revision,
  ]);
}

export function trial(run) {
  return isolated(async (lab) => {
    const { pool } = lab;
    // Only the fields used by the claim and the citation gate.
    await pool.query(`
      create table proposal(scope text, thread text, actor text, snapshot jsonb,
        state text default 'pending', created timestamptz default now(), primary key(scope,thread));
      create table inbox(id text primary key, scope text, thread text, actor text,
        intent text default 'why', reply text, reply_snapshot jsonb, sent timestamptz,
        sending timestamptz, suppressed_at timestamptz, legacy_hold boolean default false,
        event_ts text, command jsonb, response_ts text, receipt_verified boolean not null default false);`);
    const request = requests[0];
    await pool.query("insert into proposal(scope,thread,actor,snapshot) values('lab',$1,$2,$3)", [
      request.thread,
      request.actor,
      snapshot,
    ]);
    await install(pool, 'lab', note);
    async function prepare(event, query = [1, 0], load) {
      await pool.query(
        "insert into inbox(id,scope,thread,actor,reply,reply_snapshot) values($1,'lab',$2,$3,$4,$5)",
        [
          event,
          request.thread,
          request.actor,
          '확정 회의록 “' + page.decision + '” · https://www.notion.so/' + note,
          snapshot,
        ],
      );
      return ask(lab, { ...request, event }, query, load);
    }
    await run(lab, prepare);
  });
}

export async function claim(pool, event) {
  const result = await pool.query(
    'update inbox set sending=now() where id=$1 and sending is null and sent is null and not legacy_hold and suppressed_at is null',
    [event],
  );
  return result.rowCount;
}
