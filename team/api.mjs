import pg from 'pg';
import { readFileSync } from 'node:fs';
import { allowed, snapshot } from './policy.mjs';
import { setTimeout as delay } from 'node:timers/promises';
const env = process.env;
export const mock = env.LAB_MOCK === '1';
const secret = mock
  ? {}
  : Object.fromEntries(
      readFileSync('/run/secrets/team', 'utf8')
        .split(/\r?\n/)
        .filter((l) => /^[A-Z_]+=/.test(l))
        .map((l) => [l.split('=')[0], l.slice(l.indexOf('=') + 1).trim()]),
    );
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
  const socket = method === 'apps.connections.open';
  const get = method.startsWith('conversations.');
  const r = await request(
    base + method + (get ? '?' + new URLSearchParams(data) : ''),
    socket ? secret.SLACK_APP_TOKEN : secret.SLACK_BOT_TOKEN,
    get ? undefined : (data ?? {}),
    get ? 'GET' : 'POST',
  );
  if (!r.ok) throw Error('Slack ' + r.error);
  return r;
}
export let cfg;
export async function init() {
  await pool.query(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'));
  const auth = await slack('auth.test');

  const channel = mock ? 'CLABONLY' : secret.SLACK_CHANNEL;
  const note = mock ? 'note' : secret.NOTION_NOTE;
  const task = mock ? 'task' : secret.NOTION_TASK;
  if (
    !mock &&
    (!/^[CG][A-Z0-9]+$/.test(channel) ||
      ![note, task].every((x) => /^[a-f0-9-]{32,36}$/i.test(x)) ||
      !secret.NOTION_TOKEN ||
      !secret.SLACK_APP_TOKEN)
  )
    throw Error('Check team.env');
  if (!auth.user_id || !auth.team_id) throw Error('Slack identity missing');
  cfg = {
    team: auth.team_id,
    bot: auth.user_id,
    app: null,
    channel,
    note,
    task,
    scope: [auth.team_id, auth.user_id, channel, note, task].join(':'),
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
async function notion(id, data) {
  const wait = Math.max(0, next - Date.now());
  next = Date.now() + wait + (mock ? 0 : 360);
  await delay(wait);
  return request(
    (mock ? base : 'https://api.notion.com/v1/') + 'pages/' + id,
    secret.NOTION_TOKEN,
    data,
    data ? 'PATCH' : 'GET',
  );
}
export async function current() {
  return snapshot(...(await Promise.all([notion(cfg.note), notion(cfg.task)])), cfg);
}
export const update = (status) =>
  notion(cfg.task, {
    properties: { 상태: { rich_text: [{ type: 'text', text: { content: status } }] } },
  });
