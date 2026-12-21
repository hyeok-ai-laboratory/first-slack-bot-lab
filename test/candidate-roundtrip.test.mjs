import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { exercise } from '../experiments/197/events.mjs';
import { envelope } from '../experiments/197/check.mjs';

const config = { SLACK_TEAM: 'TLAB', SLACK_CHANNEL: 'CLAB', SLACK_TESTER: 'ULAB' };
test('대화 대상과 다른 사용자 입력을 다른 사건으로 구분한다', () => {
  const root = envelope(config, 'First', '1000000000.000001', '회의록 반영해줘');
  const foreign = envelope(
    config,
    'Second',
    '1000000000.000002',
    '승인',
    root.payload.event.ts,
    'UOTHER',
  );
  assert.notEqual(root.payload.event_id, foreign.payload.event_id);
  assert.equal(root.payload.event.channel, config.SLACK_CHANNEL);
  assert.equal(root.payload.event.user, config.SLACK_TESTER);
  assert.equal(foreign.payload.event.user, 'UOTHER');
  assert.equal(foreign.payload.event.thread_ts, root.payload.event.ts);
});
for (const mode of ['normal', 'lost'])
  test('가상 전송 경계에서 수신처와 반영 시점을 검증한다 ' + mode, async (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'roundtrip-'));
    const file = join(dir, 'input');
    writeFileSync(file + '.thread', 'thread');
    const saved = { fetch: globalThis.fetch, WebSocket: globalThis.WebSocket };
    t.after(() => {
      Object.assign(globalThis, saved);
      rmSync(dir, { recursive: true, force: true });
    });
    globalThis.fetch = async () => {
      throw Error('blocked');
    };
    const rows = { 5: { properties: { 상태: { rich_text: [{ plain_text: '대기' }] } } } };
    const log = [];
    exercise({ config, ids: { task: 'task' }, rows, file, log: (e) => log.push(e), mode });
    const post = (channel, thread_ts) =>
      fetch('https://slack.com/api/chat.postMessage', {
        method: 'POST',
        body: JSON.stringify({ channel, thread_ts, mrkdwn: false }),
      });
    await assert.rejects(post('COTHER', 'thread'));
    await assert.rejects(post('CLAB', 'other'));
    assert(!log.includes('post'));
    assert((await post('CLAB', 'thread')).ok);
    const patch = (id) =>
      fetch('https://api.notion.com/v1/pages/' + id, {
        method: 'PATCH',
        body: JSON.stringify({
          properties: { 상태: { rich_text: [{ text: { content: '진행' } }] } },
        }),
      });
    await assert.rejects(patch('other'), /blocked/);
    assert.equal(rows[5].properties.상태.rich_text[0].plain_text, '대기');
    if (mode === 'lost') await assert.rejects(patch('task'), /Response lost/);
    else assert((await patch('task')).ok);
    assert.equal(rows[5].properties.상태.rich_text[0].plain_text, '진행');
    assert.equal(log.filter((x) => x === 'patch').length, 1);
  });
