import assert from 'node:assert/strict';
import { writeFileSync, readFileSync, renameSync, unlinkSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { plan } from '../170/check.mjs';
import { until } from '../74/events.mjs';

export function confirmed(r, acks, expected, writes) {
  assert.deepEqual([r.acks, r.count, r.writes, r.taskWrites], [acks, expected.length, writes, 0]);
  assert.equal(r.posts.length, expected.length);
  for (const [i, [thread, pattern]] of expected.entries()) {
    const p = r.posts[i];
    assert.equal(p.channel, 'CLABONLY');
    assert.equal(p.thread_ts, thread);
    assert.match(p.text, pattern);
  }
}

export async function check({ home, pool, control, restart }) {
  const file = home + '/credit.json';
  const journal = () => JSON.parse(readFileSync(home + '/runtime-state.json', 'utf8'));
  const supply = (d) => {
    writeFileSync(file + '.tmp', JSON.stringify(d));
    renameSync(file + '.tmp', file);
  };
  const expected = [];
  let acks = 0;
  let seq = 0;
  function event(cmd, thread) {
    const id = 'Resume' + ++seq;
    const ts = (Date.now() / 1000).toFixed(3) + String(seq).padStart(3, '0');
    return { cmd, ts, thread, i: 0, id };
  }
  async function transmit(events, redelivery = false) {
    acks += events.length;
    await control({ events, redelivery });
    await until('socket acknowledgement', async () => (await control()).acks === acks);
  }
  async function deliver(e, pattern) {
    await transmit([e, e]);
    const test = pattern
      ? 'receipt_verified and sent is not null and suppressed_at is null'
      : 'not receipt_verified and sent is null and suppressed_at is not null';
    await until(
      'inbox ' + e.id,
      async () =>
        (
          await pool.query('select 1 from inbox where id=$1 and sending is null and ' + test, [
            'Ev' + e.id,
          ])
        ).rowCount === 1,
    );
    if (pattern) expected.push([e.thread ?? e.ts, pattern]);
  }
  async function boot() {
    const status = async () =>
      (
        await pool.query(
          'select pg_postmaster_start_time()::text as boot,generation::int from socket_health where connected and boot=pg_postmaster_start_time()',
        )
      ).rows[0];
    const prior = await status();
    assert(prior);
    const saved = journal();
    pool = await restart();
    await until('new socket and database', async () => {
      const now = await status();
      return now && now.generation > prior.generation && now.boot !== prior.boot;
    });
    assert.deepEqual(journal(), saved);
    assert.equal(
      (
        await pool.query(
          'select 1 from bot_write_control where revision=2 and not paused and approval_guard_ready()',
        )
      ).rowCount,
      1,
    );
  }
  const original = plan(Date.now());
  supply(original);
  assert.equal((await pool.query('select switch_approvals(1,false) as s')).rows[0].s, 'enabled 2');
  await delay(15);
  const root = event('회의록 반영해줘');
  await deliver(root, /대기 → 진행/);
  const digest = journal().plan;
  assert(digest);
  // Only change the polling deadline of the next approval in this temporary DB.
  await pool.query("alter table inbox alter column next_try set default now()+interval '1 hour'");
  const waiting = event('승인', root.ts);
  await transmit([waiting, waiting]);
  await pool.query('alter table inbox alter column next_try set default now()');
  const queued = async () =>
    assert.equal(
      (
        await pool.query(
          "select 1 from inbox where id=$1 and intent='approve' and next_try>now() and reply is null and attempts=0 and sent is null and suppressed_at is null",
          ['Ev' + waiting.id],
        )
      ).rowCount,
      1,
    );
  await queued();
  unlinkSync(file);
  await deliver(event('회의록 근거 A'));
  assert.equal(journal().plan, null);
  assert(journal().blocked > 0);
  supply(original);
  await boot();
  await transmit([waiting, waiting], true);
  await queued();
  await deliver(event('승인', root.ts));
  assert.equal(journal().plan, null);
  confirmed(await control({ from: 0 }), 10, expected, 0);
  console.log(
    'restart 1: queued approval retained, restored plan blocked, 10 acks, 1 post, 0 writes',
  );

  await delay(25);
  supply(plan(Date.now()));
  await pool.query('update inbox set next_try=now() where id=$1', ['Ev' + waiting.id]);
  await until(
    'old event closed',
    async () =>
      (
        await pool.query(
          'select 1 from inbox where id=$1 and attempts=1 and suppressed_at is not null and sent is null and sending is null and reply is null',
          ['Ev' + waiting.id],
        )
      ).rowCount === 1,
  );
  assert(journal().plan && journal().plan !== digest);
  assert.equal(
    (await pool.query("select 1 from proposal where thread=$1 and state='pending'", [root.ts]))
      .rowCount,
    1,
  );
  confirmed(await control({ from: 0 }), 10, expected, 0);

  const fresh = event('회의록 반영해줘');
  await deliver(fresh, /대기 → 진행/);
  const approved = event('승인', fresh.ts);
  await deliver(approved, /재조회 확인/);
  confirmed(await control({ from: 0 }), 14, expected, 1);
  console.log(
    'new plan: prior approval suppressed, new approval confirmed, 14 acks, 3 posts, 1 write',
  );
  await boot();
  await transmit([waiting, fresh, approved], true);
  await deliver(event('승인', fresh.ts), /재조회 확인/);
  await deliver(event('결과', fresh.ts), /재조회 확인/);
  confirmed(await control({ from: 0 }), 21, expected, 1);
  const {
    rows: [summary],
  } =
    await pool.query(`select count(*)::int as total,count(*) filter(where receipt_verified)::int as sent,
 count(*) filter(where suppressed_at is not null)::int as stopped from inbox`);
  assert.deepEqual(summary, { total: 8, sent: 5, stopped: 3 });
  assert.equal(
    (await pool.query("select 1 from proposal where state='applied' and thread=$1", [fresh.ts]))
      .rowCount,
    1,
  );
  assert.equal((await pool.query('select 1 from bot_now where posts=0 and writes=0')).rowCount, 1);
  console.log(
    'restart 2: replay, repeated approval and result, 21 acks, 5 posts, 3 suppressed, 1 write',
  );
}
