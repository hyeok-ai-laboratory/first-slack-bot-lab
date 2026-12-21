import assert from 'node:assert/strict';
import { until } from '../74/events.mjs';
import { roots, questions, envelopes, verify } from './batch.mjs';
export async function check({ control, restart, pool }) {
  const first = roots();
  const wait = async (n, acks) =>
    until(
      'verified batch ' + n,
      async () => {
        const r = await control();
        return (
          r.acks === acks &&
          r.count === n &&
          (await pool.query('select 1 from inbox where receipt_verified and sent is not null'))
            .rowCount === n
        );
      },
      90000,
    );
  await control({ events: envelopes(first) });
  await wait(6, 14);
  const next = questions(first);
  await control({ events: envelopes(next) });
  await wait(12, 28);
  async function inspect(acks) {
    const r = await control({ from: 0 });
    assert.deepEqual([r.acks, r.count, r.writes, r.taskWrites], [acks, 12, 0, 0]);
    assert.equal((await pool.query('select 1 from inbox')).rowCount, 12);
    assert.equal(
      (await pool.query('select 1 from proposal union all select 1 from task_requests')).rowCount,
      0,
    );
    assert.equal((await pool.query('select 1 from lab156_decision where allowed')).rowCount, 6);
    const { rows } =
      await pool.query(`select q.thread,q.event_id,q.matched,e.reply_snapshot->>'lookup' as root_id,
      (q.actor=e.actor and e.actor=r.actor and e.receipt_verified and r.receipt_verified
        and e.thread=q.thread and r.thread=q.thread and r.event_ts=q.thread) as verified
      from lab50.question q left join inbox e on q.event_id=e.id
      left join inbox r on r.id=e.reply_snapshot->>'lookup'`);
    verify(first, next, r.posts, rows);
  }
  await inspect(28);
  console.log('6 threads, 28 acks, 12 replies, 6 matched, 0 writes');
  pool = await restart();
  await control({ events: [...next, ...first], redelivery: true });
  await wait(12, 40);
  await inspect(40);
  console.log('n8n and database restarted, 40 acks, 12 replies, 0 extra searches');
  // A replay alone would also appear quiet if the worker stopped consuming new requests.
  const fresh = { ...questions(first)[0], id: 'BatchFresh' };
  await control({ events: [fresh, fresh] });
  await wait(13, 42);
  const live = await control({ from: 12 });
  assert.deepEqual(
    [live.acks, live.count, live.posts.length, live.writes, live.taskWrites],
    [42, 13, 1, 0, 0],
  );
  assert.equal(live.posts[0].channel, 'CLABONLY');
  assert.equal(live.posts[0].thread_ts, fresh.thread);
  assert.match(live.posts[0].text, /^확정 회의록 “A → 진행” .*notion.*\n변경 사유 미확인/);
  assert.equal((await pool.query('select 1 from inbox')).rowCount, 13);
  assert.equal((await pool.query('select 1 from lab50.question')).rowCount, 7);
  assert.equal(
    (
      await pool.query(
        `select 1 from lab50.question q join inbox e on e.id=q.event_id
     where q.event_id='EvBatchFresh' and q.matched and q.thread=$1 and e.receipt_verified
     and e.reply_snapshot->>'lookup'=$2`,
        [fresh.thread, 'Ev' + first.at(-1).id],
      )
    ).rowCount,
    1,
  );
  console.log('fresh after restart: 42 acks, 13 replies, 7 matches, 0 writes');
}
