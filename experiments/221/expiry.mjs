import { readFileSync } from 'node:fs';
export const expiry = readFileSync(new URL('./expiry.sql', import.meta.url), 'utf8');
export async function pulse(db, id) {
  return (await db.query('select lab217.active($1) as ok', [id])).rows[0].ok;
}
