import { readFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { allowed, privateChannel, snapshot } from './policy.mjs';
import { expectedBot, id, readSettings, target } from './target.mjs';

function schema(source, cfg) {
  const fields = {
    이름: 'title',
    상태: 'rich_text',
    결정: 'rich_text',
    확정: 'checkbox',
    요청키: 'rich_text',
  };
  return (
    source?.object === 'data_source' &&
    id(source.id) === cfg.source &&
    source.parent?.type === 'database_id' &&
    id(source.parent.database_id) === cfg.database &&
    source.in_trash === false &&
    source.archived === false &&
    Object.entries(fields).every(([key, type]) => source.properties?.[key]?.type === type)
  );
}

// Return stage names only. Do not import the worker, open a socket, or enumerate pages.
export async function inspect(raw, send = fetch, wait = delay) {
  let stage = 'settings';
  try {
    const settings = readSettings(raw);
    const cfg = target(settings);
    async function read(url, token, notion = false) {
      const headers = { Authorization: 'Bearer ' + token };
      if (notion) headers['Notion-Version'] = '2025-09-03';
      const response = await send(url, {
        method: url === 'https://slack.com/api/auth.test' ? 'POST' : 'GET',
        redirect: 'error',
        signal: AbortSignal.timeout(8000),
        headers,
      });
      if (!response.ok) throw Error('unavailable');
      const body = await response.json();
      if (!notion && body?.ok !== true) throw Error('unavailable');
      return body;
    }
    const slack = (method) => read('https://slack.com/api/' + method, settings.SLACK_BOT_TOKEN);
    stage = 'workspace';
    const auth = await slack('auth.test');
    if (!expectedBot(auth, settings)) return { ok: false, stage };
    stage = 'channel';
    const channel = settings.SLACK_CHANNEL;
    const info = await slack('conversations.info?channel=' + channel);
    if (!privateChannel(info.channel, { channel, team: settings.SLACK_TEAM }))
      return { ok: false, stage };
    const members = await slack('conversations.members?channel=' + channel + '&limit=100');
    if (
      !allowed(
        info.channel,
        members,
        { channel, team: settings.SLACK_TEAM, bot: auth.user_id, tester: settings.SLACK_TESTER },
        auth.user_id,
      )
    )
      return { ok: false, stage };
    stage = 'source';
    const notion = (path) => read('https://api.notion.com/v1/' + path, settings.NOTION_TOKEN, true);
    if (!schema(await notion('data_sources/' + cfg.source), cfg)) return { ok: false, stage };
    stage = 'pages';
    const page = async (key) => {
      await wait(360);
      return notion('pages/' + key);
    };
    const note = await page(cfg.note);
    const task = await page(cfg.task);
    const primary = snapshot(note, task, cfg);
    if (
      !primary ||
      task.properties?.이름?.type !== 'title' ||
      task.properties.확정?.checkbox !== false ||
      task.properties.결정?.rich_text?.length !== 0 ||
      !Array.isArray(task.properties.요청키?.rich_text)
    )
      return { ok: false, stage };
    if (cfg.checkNote) {
      stage = 'comparison';
      const second = snapshot(await page(cfg.checkNote), task, { ...cfg, note: cfg.checkNote });
      if (!second || second.quote !== primary.quote) return { ok: false, stage };
    }
    return { ok: true, stage: 'readable' };
  } catch {
    return { ok: false, stage };
  }
}

export async function inspectFile(path) {
  try {
    const before = readFileSync(path, 'utf8');
    const result = await inspect(before);
    if (readFileSync(path, 'utf8') === before) return result;
  } catch {
    // Never include the file path, API response or credential in the result.
  }
  return { ok: false, stage: 'settings' };
}

export async function requireReady(path) {
  const result = await inspectFile(path);
  if (!result.ok) {
    console.error(JSON.stringify(result));
    process.exit(1);
  }
}

if (import.meta.main) {
  const result = await inspectFile(new URL('../.local/team.env', import.meta.url));
  console.log(JSON.stringify(result));
  if (!result.ok) process.exitCode = 1;
}
