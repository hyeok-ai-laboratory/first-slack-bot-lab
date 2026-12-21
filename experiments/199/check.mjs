import assert from 'node:assert/strict';
import { writeFileSync, renameSync } from 'node:fs';
import { until } from '../74/events.mjs';
import { envelope } from '../197/check.mjs';

export async function check({ pool, file, config, count, mode, observe }) {
  const before = mode === 'before-window';
  const at = (ms) => (ms / 1000).toFixed(3) + '000';
  const start = Date.parse(observe);
  async function send(id, ts) {
    const e = envelope(config, id, ts, '회의록 반영해줘');
    writeFileSync(file + '.thread', ts);
    writeFileSync(file + '.tmp', JSON.stringify([e, e]));
    renameSync(file + '.tmp', file);
    await until('two acks', () => count('ack-' + e.envelope_id) === 2);
  }
  async function waitFor(id, condition) {
    await until(
      id,
      async () => {
        const { rows } = await pool.query(
          'select sent,receipt_verified,suppressed_at,reply from inbox where id=$1',
          [id],
        );
        return rows.length === 1 && condition(rows[0]);
      },
      45000,
    );
  }
  const delivered = (row) =>
    row.sent && row.receipt_verified && !row.suppressed_at && /대기 → 진행/.test(row.reply);
  await send('Late', at(start - 10000));
  if (before) await waitFor('EvLate', delivered);
  else {
    await send('Boundary', at(start));
    await send('Future', at(Date.now() + 3600000));
    assert.equal((await pool.query('select 1 from inbox')).rowCount, 0);
  }
  const queued = at(start - 5000);
  writeFileSync(file + '.thread', queued);
  await pool.query(
    `insert into inbox(id,scope,actor,thread,intent,event_ts)
   select 'EvQueued',scope,$1,$2,'preview',$2 from bot_write_control where singleton`,
    [config.SLACK_TESTER, queued],
  );
  await waitFor(
    'EvQueued',
    before ? delivered : (row) => row.suppressed_at && !row.sent && !row.reply,
  );
  assert.equal(count('post'), before ? 2 : 0);
  assert.equal((await pool.query('select 1 from proposal')).rowCount, before ? 2 : 0);
  console.log('previous period replies', count('post'), 'queued suppressed', !before);
  await send('Current', at(Date.now()));
  await waitFor('EvCurrent', delivered);
  assert.equal(count('post'), before ? 3 : 1);
  assert.equal(count('patch'), 0);
  console.log('fresh request: 1 reply, 0 changes');
}
