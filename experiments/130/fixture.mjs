import { fixtures } from '../10/mention.mjs';
import { fixtureTarget, target } from '../../team/target.mjs';

export const { channel } = fixtures();
export const config = {
  ...fixtureTarget,
  SLACK_TEAM: channel.context_team_id,
  SLACK_TESTER: 'ULAB',
  SLACK_CHANNEL: channel.id,
  SLACK_APP_TOKEN: 'fixture-app',
  SLACK_BOT_TOKEN: 'fixture-bot',
  NOTION_TOKEN: 'fixture-note',
};
export const raw = (data) =>
  Object.entries(data)
    .map(([k, v]) => k + '=' + v)
    .join('\n');
export const ids = target(config);
export const check = 'ffffffffffff4fff8fffffffffffffff';
export const text = (plain_text) => [{ type: 'text', plain_text }];
export function sample() {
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
