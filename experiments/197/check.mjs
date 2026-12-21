import assert from 'node:assert/strict';
import { writeFileSync, renameSync } from 'node:fs';
import { until } from '../74/events.mjs';

export function envelope(
  config,
  id,
  ts,
  cmd,
  thread,
  user = config.SLACK_TESTER,
  channel = config.SLACK_CHANNEL,
) {
  return {
    type: 'events_api',
    envelope_id: 'Env' + id,
    payload: {
      type: 'event_callback',
      team_id: config.SLACK_TEAM,
      api_app_id: 'ALAB',
      event_id: 'Ev' + id,
      is_ext_shared_channel: false,
      event: { type: 'app_mention', channel, user, text: '<@UBOT> ' + cmd, ts, thread_ts: thread },
    },
  };
}

export async function check({ pool, file, config, count, mode }) {
  let n = 0;
  const stamp = () => (Date.now() / 1000).toFixed(3) + String(++n).padStart(3, '0');
  const root = stamp();
  writeFileSync(file + '.thread', root);
  async function send(e) {
    writeFileSync(file + '.tmp', JSON.stringify([e, e]));
    renameSync(file + '.tmp', file);
    await until('acks ' + e.envelope_id, () => count('ack-' + e.envelope_id) === 2);
  }
  async function ask(id, cmd, text, posts, writes) {
    const event = envelope(
      config,
      id,
      id === 'Root' ? root : stamp(),
      cmd,
      id === 'Root' ? undefined : root,
    );
    await send(event);
    await until(
      'receipt ' + id,
      async () => {
        const { rows } = await pool.query(
          'select actor,thread,reply from inbox where id=$1 and sent is not null and receipt_verified',
          ['Ev' + id],
        );
        if (!rows.length) return false;
        assert.equal(rows[0].actor, config.SLACK_TESTER);
        assert.equal(rows[0].thread, root);
        assert.match(rows[0].reply, text);
        return true;
      },
      50000,
    );
    assert.equal(count('post'), posts);
    assert.equal(count('patch'), writes);
    assert.equal((await pool.query('select 1 from inbox')).rowCount, posts);
    console.log(id, 'replies', posts, 'changes', writes);
  }
  await send(
    envelope(
      config,
      'Channel',
      stamp(),
      '회의록 반영해줘',
      undefined,
      config.SLACK_TESTER,
      'COTHER',
    ),
  );
  await ask('Root', '회의록 반영해줘', /대기 → 진행/, 1, 0);
  await send(envelope(config, 'Actor', stamp(), '승인', root, 'UOTHER'));
  assert.equal((await pool.query('select 1 from inbox')).rowCount, 1);
  assert.equal(count('patch'), 0);
  const expected = /재조회 확인 · A 상태 진행/;
  await ask('Approve', '승인', expected, 2, 1);
  assert.equal(count('lost'), Number(mode === 'lost'));
  const seen = count('readback');
  assert(seen >= 1);
  await ask('Result', '결과', expected, 3, 1);
  assert(count('readback') > seen);
  await ask('Again', '승인', expected, 4, 1);
  assert.deepEqual((await pool.query('select state from proposal')).rows, [{ state: 'applied' }]);
  console.log(mode, '12 acks, 4 replies, 1 change, readback verified');
}
