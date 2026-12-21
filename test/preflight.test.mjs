import test from 'node:test';
import assert from 'node:assert/strict';
import { fixtures } from '../experiments/10/mention.mjs';
import { fixtureTarget, target } from '../team/target.mjs';
import { inspect } from '../team/preflight.mjs';

const { channel } = fixtures();
const config = {
  ...fixtureTarget,
  SLACK_TEAM: channel.context_team_id,
  SLACK_TESTER: 'ULAB',
  SLACK_CHANNEL: channel.id,
  SLACK_APP_TOKEN: 'fixture-app',
  SLACK_BOT_TOKEN: 'fixture-bot',
  NOTION_TOKEN: 'fixture-note',
};
const raw = (data) =>
  Object.entries(data)
    .map(([k, v]) => k + '=' + v)
    .join('\n');
const ids = target(config);
const check = 'ffffffffffff4fff8fffffffffffffff';
const text = (plain_text) => [{ type: 'text', plain_text }];
function sample() {
  const page = (id) => ({
    object: 'page',
    id,
    archived: false,
    in_trash: false,
    last_edited_time: '2030-01-01T00:00:00Z',
    parent: { type: 'data_source_id', data_source_id: ids.source, database_id: ids.database },
  });
  const note = (id) => ({
    ...page(id),
    properties: { 확정: { checkbox: true }, 결정: { rich_text: text('A → 진행') } },
  });
  return [
    { ok: true, user_id: 'UBOT', bot_id: 'BBOT', team_id: config.SLACK_TEAM },
    { ok: true, channel: { ...channel } },
    { ok: true, members: ['UBOT', 'ULAB'] },
    {
      object: 'data_source',
      id: ids.source,
      parent: { type: 'database_id', database_id: ids.database },
      archived: false,
      in_trash: false,
      properties: {
        이름: { type: 'title' },
        결정: { type: 'rich_text' },
        확정: { type: 'checkbox' },
        상태: { type: 'rich_text' },
        요청키: { type: 'rich_text' },
      },
    },
    note(ids.note),
    {
      ...page(ids.task),
      properties: {
        이름: { type: 'title', title: text('A') },
        확정: { checkbox: false },
        결정: { rich_text: [] },
        상태: { rich_text: text('대기') },
        요청키: { rich_text: [] },
      },
    },
    note(check),
  ];
}
const routes = [
  'https://slack.com/api/auth.test',
  'https://slack.com/api/conversations.info?channel=' + channel.id,
  'https://slack.com/api/conversations.members?channel=' + channel.id + '&limit=100',
  'https://api.notion.com/v1/data_sources/' + ids.source,
  ...[ids.note, ids.task, check].map((k) => 'https://api.notion.com/v1/pages/' + k),
];
async function run(rows, expected, n, settings = config) {
  const calls = [];
  const result = await inspect(
    raw(settings),
    async (url, opts) => {
      const item = rows[calls.length];
      calls.push([url, opts]);
      if (item instanceof Error) throw item;
      return item instanceof Response ? item : Response.json(item);
    },
    async () => {},
  );
  assert.deepEqual(result, { ok: expected === 'readable', stage: expected });
  assert.equal(calls.length, n);
  for (const [i, [url, o]] of calls.entries()) {
    assert.equal(url, routes[i]);
    assert.equal(o.method, i === 0 ? 'POST' : 'GET');
    assert.equal(o.redirect, 'error');
    assert.equal(o.body, undefined);
    assert.equal(o.headers.Authorization, 'Bearer ' + (i < 3 ? 'fixture-bot' : 'fixture-note'));
  }
}
test('고정 대상만 확인하고 소켓, 메시지, 쓰기와 전체 문서 조회를 실행하지 않는다', async () => {
  await run(sample(), 'readable', 6);
  await run(sample(), 'readable', 7, { ...config, NOTION_CHECK_NOTE: check });
  for (const v of ['', 'OTHER', 'T123&channel=other'])
    await run([], 'settings', 0, { ...config, SLACK_TEAM: v });
  const wrong = sample();
  wrong[0].team_id = 'TOTHER';
  await run(wrong, 'workspace', 1);
  const user = sample();
  delete user[0].bot_id;
  await run(user, 'workspace', 1);
});
test('공유 여부와 팀이 다르면 구성원 조회도 하지 않고 불완전한 목록에서 중단한다', async () => {
  for (const item of [
    { id: 'COTHER' },
    { is_shared: true },
    { is_im: true },
    { is_member: false },
    { is_private: false },
    { context_team_id: 'TOTHER' },
  ]) {
    const rows = sample();
    Object.assign(rows[1].channel, item);
    await run(rows, 'channel', 2);
  }
  for (const item of [
    { members: ['UOTHER'] },
    { members: ['UBOT', 'UBOT'] },
    { members: ['UBOT'] },
    { members: ['UBOT', 'OTHER'] },
    { response_metadata: { next_cursor: 'more' } },
  ]) {
    const rows = sample();
    Object.assign(rows[2], item);
    await run(rows, 'channel', 3);
  }
});
test('소속 변경, 보관, 필수 속성 오류와 결정 충돌을 구분한다', async () => {
  for (const mutate of [
    (r) => (r.parent.database_id = ids.note),
    (r) => (r.archived = true),
    (r) => (r.properties.이름.type = 'text'),
    (r) => delete r.properties.요청키,
  ]) {
    const rows = sample();
    mutate(rows[3]);
    await run(rows, 'source', 4);
  }
  for (const mutate of [
    (r) => (r[4].parent.data_source_id = check),
    (r) => (r[5].in_trash = true),
    (r) => (r[4].properties.확정.checkbox = false),
    (r) => (r[5].properties.확정.checkbox = true),
  ]) {
    const rows = sample();
    mutate(rows);
    await run(rows, 'pages', 6);
  }
  const rows = sample();
  rows[6].properties.결정.rich_text = text('A → 완료');
  await run(rows, 'comparison', 7, { ...config, NOTION_CHECK_NOTE: check });
});
test('오류 원문을 내보내지 않고 재시도하거나 다른 호스트로 이동하지 않는다', async () => {
  for (const bad of [
    new Error('private'),
    new Response('private', { status: 429 }),
    Response.redirect('https://example.invalid/'),
    { ok: false, error: 'private' },
  ]) {
    const rows = sample();
    rows[0] = bad;
    await run(rows, 'workspace', 1);
  }
});

test('실제 경로는 지정 계정과 봇 두 명만 조회를 계속한다', async () => {
  for (const tester of [undefined, '', 'CLAB', 'U LAB']) {
    const settings = { ...config, SLACK_TESTER: tester };
    if (tester === undefined) delete settings.SLACK_TESTER;
    await run([], 'settings', 0, settings);
  }
  for (const members of [
    ['UBOT', 'UOTHER'],
    ['UBOT', 'ULAB', 'UOTHER'],
  ]) {
    const rows = sample();
    rows[2].members = members;
    await run(rows, 'channel', 3);
  }
  await run(sample(), 'channel', 3, { ...config, SLACK_TESTER: 'UBOT' });
  const reversed = sample();
  reversed[2].members.reverse();
  await run(reversed, 'readable', 6);
});
