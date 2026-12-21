import { readFileSync } from 'node:fs';
const query = readFileSync(new URL('./check.sql', import.meta.url), 'utf8');
export async function check(pool, scope) {
  if (typeof scope !== 'string' || !scope.trim() || scope.trim() !== scope)
    return { status: 'unknown' };
  let db;
  try {
    db = await pool.connect();
    await db.query('begin read only');
    await db.query("set local statement_timeout='3s'");
    await db.query('set local row_security=off');
    const {
      rows: [row],
    } = await db.query(query, [scope]);
    await db.query('commit');
    const { active, pending, queued, uncertain, review } = row;
    const values = [active, pending, queued, uncertain, review];
    if (!values.every((n) => Number.isSafeInteger(n) && n >= 0)) return { status: 'unknown' };
    if (!row.present) return { status: 'empty' };
    return {
      status: values.some((n) => n > 0) ? 'blocked' : 'none-observed',
      active,
      pending,
      queued,
      uncertain,
      review,
    };
  } catch {
    return { status: 'unknown' };
  } finally {
    db?.release(true);
  }
}
