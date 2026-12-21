import { linkFor, queryFor, checkedStatus } from './progress.mjs';
import { fixtureTarget, target, readSettings, matches } from './target.mjs';
import pg from 'pg';
import { readFileSync } from 'node:fs';
import { allowed, snapshot } from './policy.mjs';
import { setTimeout as delay } from 'node:timers/promises';
const env = process.env;
export const mock = env.LAB_MOCK === '1';
export const channelOnly = !mock || env.LAB_CHANNEL_ONLY === '1';
const secret = mock ? fixtureTarget : readSettings(readFileSync('/run/secrets/team', 'utf8'));
const base = mock ? 'http://fixture:8080/' : 'https://slack.com/api/';
export const pool = new pg.Pool({
  host: 'db',
  user: 'lab',
  database: 'lab',
  password: env.LAB_PASSWORD,
  connectionTimeoutMillis: 4000,
});
pool.on('error', () => console.warn('DB disconnected'));
async function request(url, token, data, method = 'POST') {
  const response = await fetch(url, {
    method,
    redirect: 'error',
    headers: {
      Authorization: 'Bearer ' + token,
      'Content-Type': 'application/json; charset=utf-8',
      'Notion-Version': '2025-09-03',
    },
    body: data && JSON.stringify(data),
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw Error('API ' + response.status);
  return response.json();
}
export async function slack(method, data) {
  if (
    channelOnly &&
    method === 'chat.postMessage' &&
    (!cfg?.channel || data?.channel !== cfg.channel)
  )
    throw Error('Blocked Slack destination');
  const socket = method === 'apps.connections.open';
  const get = method.startsWith('conversations.');
  const r = await request(
    base + method + (get ? '?' + new URLSearchParams(data) : ''),
    socket ? secret.SLACK_APP_TOKEN : secret.SLACK_BOT_TOKEN,
    get ? undefined : (data ?? {}),
    get ? 'GET' : 'POST',
  );
  if (r.ok !== true) throw Error('Slack request not confirmed');
  return r;
}
export let cfg;
export async function init() {
  const { database, source, note, task } = target(secret);
  const channel = mock ? 'CLABONLY' : secret.SLACK_CHANNEL;
  await pool.query(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'));
  const auth = await slack('auth.test');
  if (!auth.user_id || !auth.team_id) throw Error('Slack identity missing');
  cfg = {
    team: auth.team_id,
    bot: auth.user_id,
    app: null,
    channel,
    database,
    source,
    note,
    task,
    scope: [auth.team_id, auth.user_id, channel, database, source, note, task].join(':'),
  };
}
export async function member(actor) {
  const data = { channel: cfg.channel };
  const [info, m] = await Promise.all([
    slack('conversations.info', data),
    slack('conversations.members', { ...data, limit: 100 }),
  ]);
  return allowed(info.channel, m, cfg, actor);
}
let next = 0;
export async function notionRequest(path, data, method = 'POST') {
  const wait = Math.max(0, next - Date.now());
  next = Date.now() + wait + (mock ? 0 : 360);
  await delay(wait);
  return request(
    (mock ? base : 'https://api.notion.com/v1/') + path,
    secret.NOTION_TOKEN,
    data,
    method,
  );
}
const notion = (id, data) => notionRequest('pages/' + id, data, data ? 'PATCH' : 'GET');
export async function current() {
  const [note, task] = await Promise.allSettled([notion(cfg.note), notion(cfg.task)]);
  if (note.status === 'rejected') throw note.reason;
  if (!matches(note.value, cfg.note, cfg)) return {};
  return {
    edited: note.value.last_edited_time,
    withdrawn: note.value.properties?.확정?.checkbox !== true,
    unavailable: task.status === 'rejected',
    evidence: snapshot(note.value, task.value, cfg),
  };
}
export const update = (status) =>
  notion(cfg.task, {
    properties: { 상태: { rich_text: [{ type: 'text', text: { content: status } }] } },
  });

export async function linkedStatus() {
  const settings = mock
    ? JSON.stringify({
        scope: cfg.scope,
        repo: 'RepoLab',
        issue: 'IssueLab',
        pr: 'PullLab',
        project: 'BoardLab',
        item: 'ItemLab',
        waiting: 'opt1',
        active: 'opt2',
        done: 'opt3',
        issueNumber: 7,
        prNumber: 9,
      })
    : secret.GITHUB_LINK;
  const link = linkFor(settings, cfg.scope);
  if (!link || (!mock && !secret.GITHUB_READ_TOKEN)) return;
  const response = await request(
    mock ? base + 'graphql' : 'https://api.github.com/graphql',
    mock ? 'fixture' : secret.GITHUB_READ_TOKEN,
    queryFor(link),
  );
  return checkedStatus(link, response);
}
