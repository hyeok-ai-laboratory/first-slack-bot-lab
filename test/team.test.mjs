import { target, fixtureTarget, readSettings } from '../team/target.mjs';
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
  ...target(fixtureTarget),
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
  const base = {
    object: 'page',
    last_edited_time: 't',
    archived: false,
    in_trash: false,
    parent: {
      type: 'data_source_id',
      database_id: fixtureTarget.NOTION_DATABASE,
      data_source_id: fixtureTarget.NOTION_DATA_SOURCE,
    },
  };
  const note = {
    ...base,
    id: fixtureTarget.NOTION_NOTE,
    properties: { 확정: { checkbox: true }, 결정: { rich_text: text('A → 진행') } },
  };
  const task = {
    ...base,
    id: cfg.task,
    properties: { 이름: { type: 'title', title: text('A') }, 상태: { rich_text: text('대기') } },
  };
  assert.equal(snapshot(note, task, cfg).before, '대기');
  for (const patch of [{ archived: true }, { in_trash: true }, { id: 'other' }])
    assert(!snapshot({ ...note, ...patch }, task, cfg));
  for (const field of ['database_id', 'data_source_id', 'type']) {
    for (const value of [null, undefined, 123, 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee']) {
      const parent = { ...base.parent, [field]: value };
      assert(!snapshot({ ...note, parent }, task, cfg));
      assert(!snapshot(note, { ...task, parent }, cfg));
      assert(!snapshot({ ...note, parent }, { ...task, parent }, cfg));
    }
  }
  assert(!snapshot({ ...note, parent: null }, task, cfg));
  assert(!snapshot(note, { ...task, in_trash: undefined }, cfg));
  assert(!snapshot(task, note, cfg));
  for (const quote of ['B → 진행', 'A → 진행\nA → 완료', 'A → 임의'])
    assert(
      !snapshot(
        { ...note, properties: { ...note.properties, 결정: { rich_text: text(quote) } } },
        task,
        cfg,
      ),
    );
});
test('격리 대상의 설정 누락, 중복, 잘못된 하이픈을 시작 전에 거부한다', () => {
  for (const key of Object.keys(fixtureTarget)) {
    for (const value of [null, undefined, '', '-'.repeat(32), fixtureTarget[key] + '-']) {
      assert.throws(() => target({ ...fixtureTarget, [key]: value }), /Check Notion/);
    }
  }
  assert.throws(
    () => target({ ...fixtureTarget, NOTION_TASK: cfg.note.toUpperCase() }),
    /Check Notion/,
  );
  assert.deepEqual(
    target({ ...fixtureTarget, NOTION_TASK: cfg.task.toUpperCase() }),
    target(fixtureTarget),
  );
});

test('실행기와 봇이 같은 설정을 검사하고 중복 키를 거부한다', () => {
  const lines = Object.entries({
    ...fixtureTarget,
    SLACK_TEAM: 'TLABONLY',
    SLACK_TESTER: 'ULAB',
    SLACK_CHANNEL: 'CLABONLY',
    SLACK_APP_TOKEN: 'fake',
    SLACK_BOT_TOKEN: 'fake',
    NOTION_TOKEN: 'fake',
  }).map(([k, v]) => k + '=' + v);
  assert.deepEqual(target(readSettings(lines.join('\r\n'))), target(fixtureTarget));
  assert.throws(() => readSettings(lines.slice(1).join('\n')), /Check Notion/);
  assert.throws(() => readSettings([...lines, lines[0]].join('\n')), /Duplicate/);
});

test('보류와 수정 요청은 지정 스레드의 정확한 멘션만 받는다', () => {
  for (const [cmd, intent] of [
    ['보류', 'hold'],
    ['수정 요청', 'edit'],
  ]) {
    const text = '<@ULABBOT> ' + cmd;
    assert.equal(parse({ ...reply, event: { ...reply.event, text } }, cfg)?.intent, intent);
    assert.equal(parse({ ...root, event: { ...root.event, text } }, cfg), undefined);
    assert.equal(
      parse({ ...reply, event: { ...reply.event, text: text + ' 완료' } }, cfg),
      undefined,
    );
  }
});

test('결정 변경 이력은 제안 스레드의 정확한 멘션만 받는다', () => {
  const text = '<@ULABBOT> 변경 이력';
  assert(!parse({ ...root, event: { ...root.event, text } }, cfg));
  assert.equal(parse({ ...reply, event: { ...reply.event, text } }, cfg)?.intent, 'history');
});

test('개발 진행 상황은 최상위 멘션만 허용하고 조회 대상을 입력받지 않는다', () => {
  const text = '<@ULABBOT> 개발 진행 상황';
  assert.equal(parse({ ...root, event: { ...root.event, text } }, cfg)?.intent, 'progress');
  assert(!parse({ ...reply, event: { ...reply.event, text } }, cfg));
  assert(!parse({ ...root, event: { ...root.event, text: text + ' #99' } }, cfg));
});

test('회의록 장애 알림은 정확한 최상위 멘션으로만 전환한다', () => {
  for (const [verb, intent] of [
    ['켜기', 'watch_on'],
    ['끄기', 'watch_off'],
  ]) {
    const text = '<@ULABBOT> 회의록 장애 알림 ' + verb;
    assert.equal(parse({ ...root, event: { ...root.event, text } }, cfg)?.intent, intent);
    assert(!parse({ ...reply, event: { ...reply.event, text } }, cfg));
    assert(!parse({ ...root, event: { ...root.event, text: text + ' DM' } }, cfg));
  }
});

test('대조 회의록은 별도의 유효한 페이지 한 건만 지정할 수 있다', () => {
  const check = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
  assert.equal(
    target({ ...fixtureTarget, NOTION_CHECK_NOTE: check }).checkNote,
    check.replaceAll('-', ''),
  );
  for (const value of [
    null,
    '',
    'not-an-id',
    ...Object.values(fixtureTarget).map((v) => v.replaceAll('-', '').toUpperCase()),
  ])
    assert.throws(() => target({ ...fixtureTarget, NOTION_CHECK_NOTE: value }), /Check Notion/);
});
test('지정한 계정 이외의 멘션은 수신함에 넣지 않는다', () => {
  const pinned = { ...cfg, tester: users[0] };
  assert.equal(
    parse({ ...root, event: { ...root.event, user: users[0] } }, pinned).actor,
    users[0],
  );
  assert.equal(parse({ ...root, event: { ...root.event, user: users[1] } }, pinned), undefined);
  assert(!allowed(channel, group, pinned, users[0]));
});
