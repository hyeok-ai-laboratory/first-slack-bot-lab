import { linkFor, queryFor, checkedStatus } from './progress.mjs';
import { expectedBot, fixtureTarget, target, readSettings, matches } from './target.mjs';
import pg from 'pg';
import { readFileSync } from 'node:fs';
import { allowed, privateChannel, snapshot } from './policy.mjs';
import { setTimeout as delay } from 'node:timers/promises';
const env = process.env;
export const mock = env.LAB_MOCK === '1';
export const guardWrites = !mock || env.LAB_WRITE_CONTROL === '1';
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
  const { database, source, note, task, checkNote } = target(secret);
  const channel = mock ? 'CLABONLY' : secret.SLACK_CHANNEL;
  await pool.query(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'));
  if (guardWrites)
    await pool.query(readFileSync(new URL('./write-control.sql', import.meta.url), 'utf8'));
  const auth = await slack('auth.test');
  if (!mock && !expectedBot(auth, secret)) throw Error('Unexpected Slack workspace or bot');
  if (!auth.user_id || !auth.team_id) throw Error('Slack identity missing');
  cfg = {
    team: auth.team_id,
    bot: auth.user_id,
    ...(!mock ? { tester: secret.SLACK_TESTER } : {}),
    app: null,
    channel,
    database,
    source,
    note,
    task,
    checkNote,
    scope: [
      auth.team_id,
      auth.user_id,
      ...(!mock ? [secret.SLACK_TESTER] : []),
      channel,
      database,
      source,
      note,
      ...(checkNote ? [checkNote] : []),
      task,
    ].join(':'),
  };
  if (!mock && !(await member(cfg.bot))) throw Error('Test channel unavailable');
  if (guardWrites) await pool.query('select public.bind_approval_scope($1)', [cfg.scope]);
}
export async function member(actor) {
  const data = { channel: cfg.channel };
  const info = await slack('conversations.info', data);
  if (!privateChannel(info.channel, cfg)) return false;
  const m = await slack('conversations.members', { ...data, limit: 100 });
  return allowed(info.channel, m, cfg, actor);
}
let next = 0;
async function waitForNotion() {
  const wait = Math.max(0, next - Date.now());
  next = Date.now() + wait + (mock ? 0 : 360);
  await delay(wait);
}

function sendNotion(path, data, method) {
  return request(
    (mock ? base : 'https://api.notion.com/v1/') + path,
    secret.NOTION_TOKEN,
    data,
    method,
  );
}
export async function notionRequest(path, data, method = 'POST') {
  if (method !== 'GET' && !(method === 'POST' && path === 'data_sources/' + cfg.source + '/query'))
    throw Error('Read only');
  await waitForNotion();
  return sendNotion(path, data, method);
}
const notion = (id) => notionRequest('pages/' + id, undefined, 'GET');

// Wait before checking the audience so a queued write never relies on the earlier check.
// Once claimed, always reconcile by reading the page, even after losing the response.
export async function writePage(actor, page, data, claim) {
  await waitForNotion();
  if (!(await member(actor).catch(() => false))) return false;
  await claim('writing');
  try {
    if (page === null) await sendNotion('pages', data, 'POST');
    else await sendNotion('pages/' + page, data, 'PATCH');
  } catch {
    // The caller must read back the result without repeating the mutation.
  }
  return true;
}

// Preserve both versions even if another page could not be read. Never
// persist arbitrary rich text or accept a page from a different data source.
function observation(page, expected) {
  if (!matches(page, expected, cfg)) return null;
  const pieces = page.properties?.결정?.rich_text;
  const quote =
    Array.isArray(pieces) && pieces.length === 1 && pieces[0]?.type === 'text'
      ? pieces[0].plain_text
      : null;
  const confirmed = page.properties?.확정?.checkbox === true;
  return {
    page: expected,
    edited: page.last_edited_time,
    confirmed,
    decision:
      confirmed &&
      typeof quote === 'string' &&
      /^[가-힣A-Za-z0-9 _-]{1,60} → (대기|진행|완료)$/.test(quote)
        ? quote
        : null,
  };
}
export async function current() {
  const reads = [notion(cfg.note), notion(cfg.task)];
  if (cfg.checkNote) reads.push(notion(cfg.checkNote));
  const [note, task, check] = await Promise.allSettled(reads);
  const primary = matches(note.value, cfg.note, cfg) ? note.value : null;
  return {
    edited: primary?.last_edited_time,
    withdrawn: primary?.properties?.확정?.checkbox !== true,
    unavailable: [note, task, check].some((r) => r?.status === 'rejected'),
    pair: check
      ? [observation(primary, cfg.note), observation(check.value, cfg.checkNote)]
      : undefined,
    evidence: primary ? snapshot(primary, task.value, cfg) : undefined,
  };
}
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
