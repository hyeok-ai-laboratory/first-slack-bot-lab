import test from 'node:test';
import assert from 'node:assert/strict';
import { fixtures, selectMentions } from '../experiments/10/mention.mjs';
import { parse, allowed, snapshot } from '../team/policy.mjs';
const {
  channel,
  events: [root, reply],
} = fixtures();
const cfg = {
  app: root.api_app_id,
  team: root.team_id,
  channel: channel.id,
  bot: 'ULABBOT',
  note: 'n',
  task: 't',
};
const users = ['ULABUSER', 'ULAB2', 'ULAB3', 'ULAB4', 'ULAB5', 'ULAB6'];
const group = { members: [...users, cfg.bot] };
test('초대된 6명과 기존 멘션 경로가 일치하고 외부인은 거부한다', () => {
  const inputs = users.map((user) => ({ ...root, event: { ...root.event, user } }));
  assert.equal(selectMentions(channel, inputs).length, 6);
  for (const input of inputs) {
    const e = parse(input, cfg);
    assert.equal(e.intent, 'preview');
    assert(allowed(channel, group, cfg, e.actor));
  }
  for (const m of [
    { members: users },
    { members: [...group.members, 'U7'] },
    { ...group, response_metadata: { next_cursor: 'x' } },
  ])
    assert(!allowed(channel, m, cfg, users[0]));
  assert(!allowed(channel, group, cfg, 'U7'));
  for (const k of [
    'is_private',
    'is_member',
    'is_shared',
    'is_ext_shared',
    'is_pending_ext_shared',
    'is_org_shared',
    'is_archived',
    'is_im',
    'is_mpim',
  ]) {
    for (const v of [undefined, !channel[k]])
      assert(!allowed({ ...channel, [k]: v }, group, cfg, users[0]));
  }
});
test('팀·앱·채널 및 스레드 바인딩', () => {
  for (const key of ['team_id', 'api_app_id', 'is_ext_shared_channel', 'event_id'])
    assert.equal(parse({ ...root, [key]: undefined }, cfg), undefined);
  const text = '<@ULABBOT> 승인';
  assert(!parse({ ...root, event: { ...root.event, text } }, cfg));
  assert.equal(parse({ ...reply, event: { ...reply.event, text } }, cfg).intent, 'approve');
  for (const patch of [
    { bot_id: 'B' },
    { channel: 'COTHER' },
    { user: cfg.bot },
    { thread_ts: '1900000000.000000' },
    { text: text + '해줘' },
  ])
    assert(!parse({ ...reply, event: { ...reply.event, text, ...patch } }, cfg));
});
test('원문 한 줄과 업무명이 일치하는 확정 문서만 허용한다', () => {
  const text = (plain_text) => [{ type: 'text', plain_text }];
  const base = { object: 'page', last_edited_time: 't' };
  const note = {
    ...base,
    id: 'n',
    properties: { 확정: { checkbox: true }, 결정: { rich_text: text('A → 진행') } },
  };
  const task = {
    ...base,
    id: 't',
    properties: { 이름: { type: 'title', title: text('A') }, 상태: { rich_text: text('대기') } },
  };
  assert.equal(snapshot(note, task, cfg).before, '대기');
  for (const patch of [{ archived: true }, { in_trash: true }, { id: 'other' }])
    assert(!snapshot({ ...note, ...patch }, task, cfg));
  for (const quote of ['B → 진행', 'A → 진행\nA → 완료', 'A → 임의'])
    assert(
      !snapshot(
        { ...note, properties: { ...note.properties, 결정: { rich_text: text(quote) } } },
        task,
        cfg,
      ),
    );
});
