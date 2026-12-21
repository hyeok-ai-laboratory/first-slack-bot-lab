import { readFileSync } from 'node:fs';
import { pages, start } from '../206/cursor.mjs';
export const policy = readFileSync(new URL('./permit.sql', import.meta.url), 'utf8');
export async function arm(db, id) {
  return (
    await db.query("select lab217.arm($1,clock_timestamp()+interval '10 minutes') as ok", [id])
  ).rows[0].ok;
}
export async function submit(db, ticket, i, withdraw = false) {
  const row = pages(withdraw)[i - 1];
  return (
    await db.query('select * from lab16.receive($1,$2,$3)', [
      ticket,
      i,
      JSON.stringify({ cursor: row.position, response: row.body }),
    ])
  ).rows[0];
}
export async function collect(db, withdraw = false) {
  const ticket = await start(db);
  for (let i = 1; i <= 12; i++) {
    const row = await submit(db, ticket, i, withdraw);
    if (row.outcome !== (i === 12 ? 'ready' : 'next')) throw Error('unexpected collection state');
  }
}
