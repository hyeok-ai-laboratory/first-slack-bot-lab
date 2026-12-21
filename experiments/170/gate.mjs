import { createHash } from 'node:crypto';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { inspect } from '../163/check.mjs';

// Single local receiver only. The supervisor provisions the journal once.
// No reset on missing state, and a stopped epoch cannot be resumed by restoring its file.
export function initial() {
  return { last: 0, blocked: 0, plan: null };
}
export function evaluate(raw, state, now) {
  if (
    !Number.isSafeInteger(now) ||
    now < 1 ||
    !state ||
    !Number.isSafeInteger(state.last) ||
    !Number.isSafeInteger(state.blocked) ||
    state.last < state.blocked ||
    state.blocked < 0 ||
    !(state.plan === null || (typeof state.plan === 'string' && /^[a-f0-9]{64}$/.test(state.plan)))
  )
    throw Error('Invalid journal');
  const last = Math.max(now, state.last);
  const pause = () => ({ last, blocked: last, plan: null });
  if (now < state.last) return pause();
  try {
    const data = JSON.parse(raw);
    const start = Date.parse(data.start);
    // Validate the original admission window, then the current service interval.
    if (
      inspect(raw, start) !== 'within-input-bounds' ||
      now < Date.parse(data.observe) ||
      now >= Date.parse(data.stop)
    )
      return pause();
    if (Date.parse(data.checkedAt) <= state.blocked) return pause();
    const plan = createHash('sha256').update(raw).digest('hex');
    if (state.plan !== null && state.plan !== plan) return pause();
    return { last, blocked: state.blocked, plan };
  } catch {
    return pause();
  }
}

export function receiver(dir, clock = Date.now, creditDir = dir) {
  const path = join(dir, 'runtime-state.json');
  let broken = false;
  return function check(ts, expected) {
    if (broken) return null;
    try {
      const state = JSON.parse(readFileSync(path, 'utf8'));
      let raw = '';
      try {
        raw = readFileSync(join(creditDir, 'credit.json'), 'utf8');
      } catch {}
      const next = evaluate(raw, state, clock());
      writeFileSync(path + '.next', JSON.stringify(next), { mode: 0o600, flush: true });
      renameSync(path + '.next', path);
      if (!next.plan || (expected !== undefined && expected !== next.plan)) return null;
      if (ts !== undefined) {
        if (typeof ts !== 'string' || !/^\d{10}\.\d{6}$/.test(ts)) return null;
        const event = BigInt(ts.replace('.', ''));
        if (
          event <= BigInt(Date.parse(JSON.parse(raw).observe)) * 1000n ||
          event > BigInt(next.last) * 1000n + 999n
        )
          return null;
      }
      return next.plan;
    } catch {
      broken = true;
      return null;
    }
  };
}

// Locally queued alerts have no Slack event timestamp. Restrict the fallback
// to the receiver's internal IDs, never to an approval or a user command.
export function eventTime(e) {
  if (e.event_ts != null) return e.event_ts;
  if (!(e.received instanceof Date) || !Number.isSafeInteger(e.received.getTime())) return null;
  let time = e.received.getTime();
  if (e.intent === 'notify' && e.id.startsWith('due:')) {
    if (!Number.isFinite(e.command?.due)) return null;
    time = Math.min(time, Math.floor(e.command.due));
  } else if (!(['urgent', 'recovery'].includes(e.intent) && e.id.startsWith(e.intent + ':')))
    return null;
  return (time / 1000).toFixed(3) + '000';
}

// Classify at the caller, before a mock or service base URL is added.
export function slackPurpose(method) {
  if (method === 'chat.postMessage') return 'post';
  if (
    ['auth.test', 'apps.connections.open', 'conversations.info', 'conversations.members'].includes(
      method,
    )
  )
    return 'read';
  throw Error('Unknown Slack request');
}
export function notionPurpose(method, path, source) {
  if (
    method === 'GET' ||
    (method === 'POST' && source && path === 'data_sources/' + source + '/query')
  )
    return 'read';
  if (
    (method === 'POST' && path === 'pages') ||
    (method === 'PATCH' && /^pages\/[a-fA-F0-9-]+$/.test(path))
  )
    return 'write';
  throw Error('Unknown Notion request');
}
