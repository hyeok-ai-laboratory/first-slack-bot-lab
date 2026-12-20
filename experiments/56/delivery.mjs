import { readFileSync } from 'node:fs';
import { fixtures } from '../10/mention.mjs';
import assert from 'node:assert/strict';

export async function alerts(run) {
  const { queued, allow, claim } = await import('../34/setup.mjs');
  return queued(async (lab) => {
    const { pool } = lab;
    await pool.query(allow);
    const { ticket } = (await pool.query(claim)).rows[0];
    assert.equal(
      (await pool.query('select lab34.finish($1,429,600) as state', [ticket])).rows[0].state,
      'waiting',
    );
    await pool.query(readFileSync(new URL('./alerts.sql', import.meta.url), 'utf8'));
    await run(lab);
  });
}

const target = fixtures().channel;
const messages = {
  urgent: '가상 장애 발생',
  recovery: '가상 장애 복구',
  reminder: '가상 업무 확인',
};
export async function deliver(pool, id, channel, post) {
  // Fail closed on missing or changed flags, including a shared or public channel.
  if (
    !Object.keys(target).every((k) => channel?.[k] === target[k]) ||
    channel.pending_shared?.length
  )
    return 'blocked';
  const {
    rows: [row],
  } = await pool.query(
    `
    update lab56.outbox o set attempted=true
      where o.id=$1 and not o.attempted and exists(select from lab56.ready r where r.id=o.id)
    returning o.kind`,
    [id],
  );
  if (!row) return 'blocked';
  // A crash after this point must not cause a second post or a false recovery.
  const result = await post({ channel: target.id, text: messages[row.kind], mrkdwn: false });
  if (
    result?.ok !== true ||
    result.channel !== target.id ||
    typeof result.ts !== 'string' ||
    !/^\d{10}\.\d{6}$/.test(result.ts)
  )
    return 'unknown';
  await pool.query(
    'update lab56.outbox set receipt=$2 where id=$1 and attempted and receipt is null',
    [id, result.ts],
  );
  return 'confirmed';
}
