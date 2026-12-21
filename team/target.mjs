export function id(value) {
  if (
    typeof value !== 'string' ||
    !/^(?:[a-f0-9]{32}|[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$/i.test(value)
  )
    return null;
  return value.replaceAll('-', '').toLowerCase();
}

export function target(settings) {
  const ids = [
    settings.NOTION_DATABASE,
    settings.NOTION_DATA_SOURCE,
    settings.NOTION_NOTE,
    settings.NOTION_TASK,
  ].map(id);
  if (ids.includes(null) || new Set(ids).size !== 4)
    throw Error('Check Notion database, data source and page IDs');
  const [database, source, note, task] = ids;
  if (!Object.hasOwn(settings, 'NOTION_CHECK_NOTE')) return { database, source, note, task };
  const checkNote = id(settings.NOTION_CHECK_NOTE);
  if (!checkNote || ids.includes(checkNote)) throw Error('Check Notion comparison page');
  return { database, source, note, task, checkNote };
}

export function matches(page, expected, cfg) {
  return (
    !!expected &&
    page?.object === 'page' &&
    page.archived === false &&
    page.in_trash === false &&
    id(page.id) === expected &&
    page.parent?.type === 'data_source_id' &&
    id(page.parent.database_id) === cfg.database &&
    id(page.parent.data_source_id) === cfg.source
  );
}
export function inScope(note, task, cfg) {
  return matches(note, cfg.note, cfg) && matches(task, cfg.task, cfg);
}

export const fixtureTarget = {
  NOTION_DATABASE: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  NOTION_DATA_SOURCE: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  NOTION_NOTE: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
  NOTION_TASK: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
};

export function readSettings(data) {
  const settings = {};
  for (const line of data.split(/\r?\n/)) {
    const m = /^([A-Z_]+)=(.*)$/.exec(line);
    if (!m) continue;
    if (Object.hasOwn(settings, m[1])) throw Error('Duplicate team setting');
    settings[m[1]] = m[2].trim();
  }
  target(settings);
  if (
    !/^[UW][A-Z0-9]+$/.test(settings.SLACK_TESTER) ||
    !/^T[A-Z0-9]+$/.test(settings.SLACK_TEAM) ||
    !/^[CG][A-Z0-9]+$/.test(settings.SLACK_CHANNEL) ||
    !settings.NOTION_TOKEN ||
    !settings.SLACK_BOT_TOKEN ||
    !settings.SLACK_APP_TOKEN
  )
    throw Error('Check team.env');
  return settings;
}

export function expectedBot(auth, settings) {
  return (
    auth?.ok === true &&
    auth.team_id === settings.SLACK_TEAM &&
    /^T[A-Z0-9]+$/.test(auth.team_id) &&
    /^B[A-Z0-9]+$/.test(auth.bot_id) &&
    /^[UW][A-Z0-9]+$/.test(auth.user_id)
  );
}
