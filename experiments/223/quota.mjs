import { readFileSync } from 'node:fs';
import { stamp } from '../181/binding.mjs';
import { evaluate } from '../170/gate.mjs';
import { schema } from '../219/control.mjs';
import { expiry } from '../221/expiry.mjs';
const sql = (name) => readFileSync(new URL(name, import.meta.url), 'utf8');
export const guard = sql('./guard.sql');
export const install = () =>
  schema() +
  expiry +
  sql('../14/rules.sql').replaceAll('workflow', 'retry_worker') +
  sql('../34/queue.sql').replaceAll('workflow', 'retry_worker') +
  sql('../191/guard.sql');

// Trusted fixture owner only. Serialize the publication and the binding in
// the same transaction, with the permit locked before the singleton job.
export async function confirm(pool, raw, expected) {
  const db = await pool.connect();
  try {
    await db.query('begin');
    const id = typeof expected === 'string' ? stamp(expected) : null;
    const permit = await db.query('select 1 from lab217.slot where permit=$1 for share', [id]);
    const {
      rows: [job],
    } = await db.query('select journal from lab34.job where singleton for update');
    const {
      rows: [time],
    } = await db.query('select clock_timestamp() as now,lab217.valid() as live');
    let current = false;
    if (permit.rowCount === 1 && time.live && typeof raw === 'string') {
      try {
        const pair = JSON.parse(expected);
        current = Array.isArray(pair) && pair.length === 2 && pair[0] === stamp(raw);
      } catch {
        // An unreadable pin must also clear the previous allowance.
      }
    }
    const journal = evaluate(current ? raw : '', job.journal, time.now.getTime());
    const data = journal.plan ? JSON.parse(raw) : null;
    const stop = data?.llm === 'free-only' ? data.stop : null;
    await db.query(
      'update lab34.job set journal=$1,model_stop=$2,free_until=null,allowance_stop=null',
      [journal, stop],
    );
    const result = await db.query(`update lab34.job j set
   free_until=s.observed_at+interval '10 minutes', allowance_stop=clock_timestamp()+interval '10 minutes'
   from lab14.scenario s where j.singleton and s.singleton and j.state='waiting'
     and j.retry_at<=s.observed_at and j.model_stop>clock_timestamp() and lab217.valid()`);
    const bound = await db.query(
      'update lab34.job set permission_id=$1 where free_until is not null and lab217.valid()',
      [id],
    );
    await db.query('commit');
    return result.rowCount === 1 && bound.rowCount === 1;
  } catch (error) {
    await db.query('rollback');
    throw error;
  } finally {
    db.release();
  }
}
