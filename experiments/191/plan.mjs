import { evaluate } from '../170/gate.mjs';

// Only the scenario owner can publish inputs and confirm a fresh free allowance.
export async function publish(pool, raw, confirm = false) {
  const db = await pool.connect();
  try {
    await db.query('begin');
    const {
      rows: [{ journal }],
    } = await db.query('select journal from lab34.job where singleton for update');
    const {
      rows: [{ now, observed }],
    } = await db.query(
      'select clock_timestamp() as now, (select observed_at::text from lab14.scenario where singleton) as observed',
    );
    const next = evaluate(observed ? raw : '', journal, now.getTime());
    const data = next.plan ? JSON.parse(raw) : null;
    const stop = data?.llm === 'free-only' ? data.stop : null;
    const renew = !!stop && confirm === true;
    const keep = !!stop && next.plan === journal.plan;
    await db.query(
      `update lab34.job set journal=$1, model_stop=$2,
     free_until=case when $3 and state='waiting' and retry_at<=$5::timestamptz then $5::timestamptz+interval '10 minutes'
       when $4 then free_until end,
     allowance_stop=case when $3 and state='waiting' and retry_at<=$5::timestamptz then clock_timestamp()+interval '10 minutes'
       when $4 then allowance_stop end
    where singleton`,
      [next, stop, renew, keep, observed],
    );
    await db.query('commit');
    return !!stop;
  } catch (error) {
    await db.query('rollback');
    throw error;
  } finally {
    db.release();
  }
}
