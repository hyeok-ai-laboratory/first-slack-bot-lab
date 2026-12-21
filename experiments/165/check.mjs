import assert from 'node:assert/strict';
import { until } from '../74/events.mjs';
import { roots, questions, envelopes, verify } from './batch.mjs';
import { group, follow, checkActors } from '../187/actors.mjs';
export async function check({ control, restart, pool, six = false }) {
  const first = six ? group(roots()) : roots();
  const deliver = (events) => (six ? [...events, ...events.toReversed()] : envelopes(events));
  const initial = six ? 12 : 14;
  async function actors(events) {
    if (six) checkActors(events, (await pool.query('select id,actor,thread from inbox')).rows);
  }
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
  await control({ events: deliver(first) });
  await wait(6, initial);
  await actors(first);
  const next = six ? follow(first, questions(first)) : questions(first);
  await control({ events: deliver(next) });
  await wait(12, initial * 2);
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
    await actors([...first, ...next]);
    verify(first, next, r.posts, rows);
  }
  await inspect(initial * 2);
  console.log(
    six ? 6 : 1,
    'actors, 6 threads,',
    initial * 2,
    'acks, 12 replies, 6 matched, 0 writes',
  );
  pool = await restart();
  await control({ events: [...next, ...first], redelivery: true });
  await wait(12, initial * 2 + 12);
  await inspect(initial * 2 + 12);
  console.log(
    'n8n and database restarted, ',
    initial * 2 + 12,
    'acks, 12 replies, 0 extra searches',
  );
  // A replay alone would also appear quiet if the worker stopped consuming new requests.
  const fresh = { ...questions(first)[0], i: first.at(-1).i, id: 'BatchFresh' };
  await control({ events: [fresh, fresh] });
  const total = initial * 2 + 14;
  await wait(13, total);
  await actors([...first, ...next, fresh]);
  const live = await control({ from: 12 });
  assert.deepEqual(
    [live.acks, live.count, live.posts.length, live.writes, live.taskWrites],
    [total, 13, 1, 0, 0],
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
     where q.event_id='EvBatchFresh' and q.matched and q.actor=e.actor and q.thread=$1 and e.receipt_verified
     and e.reply_snapshot->>'lookup'=$2`,
        [fresh.thread, 'Ev' + first.at(-1).id],
      )
    ).rowCount,
    1,
  );
  console.log('fresh after restart: ', total, 'acks, 13 replies, 7 matches, 0 writes');
}
