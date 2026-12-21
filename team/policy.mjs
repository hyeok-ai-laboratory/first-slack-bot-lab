import { inScope } from './target.mjs';
import { scheduleCommand } from './calendar.mjs';
import { taskCommand } from './task-command.mjs';
export function parse(body, cfg) {
  const e = body?.event;
  if (
    body?.type !== 'event_callback' ||
    body.team_id !== cfg.team ||
    body.api_app_id !== cfg.app ||
    body.is_ext_shared_channel !== false ||
    typeof body.event_id !== 'string' ||
    !/^Ev[A-Za-z0-9]+$/.test(body.event_id) ||
    e?.channel !== cfg.channel ||
    e.type !== 'app_mention' ||
    e.bot_id ||
    e.subtype ||
    typeof e.user !== 'string' ||
    !/^[UW][A-Z0-9]+$/.test(e.user) ||
    e.user === cfg.bot ||
    ('tester' in cfg && e.user !== cfg.tester) ||
    typeof e.text !== 'string'
  )
    return;
  const thread = e.thread_ts ?? e.ts;
  if (
    ![thread, e.ts].every((t) => typeof t === 'string' && /^\d{10}\.\d{6}$/.test(t)) ||
    thread > e.ts
  )
    return;
  const prefix = '<@' + cfg.bot + '>';
  if (!e.text.startsWith(prefix)) return;
  const cmd = e.text.slice(prefix.length).trim();
  const intent = new Map(
    thread === e.ts
      ? [
          ['회의록 반영해줘', 'preview'],
          ['회의록 수집', 'collect'],
          ['회의록 장애 알림 켜기', 'watch_on'],
          ['회의록 장애 알림 끄기', 'watch_off'],
          ['개발 진행 상황', 'progress'],
        ]
      : [
          ['승인', 'approve'],
          ['반려', 'reject'],
          ['보류', 'hold'],
          ['수정 요청', 'edit'],
          ['그 이유는?', 'why'],
          ['변경 이력', 'history'],
          ['결과', 'result'],
        ],
  ).get(cmd);
  if (intent) return { id: body.event_id, actor: e.user, thread, intent, ts: e.ts };
  if (cmd.startsWith('회의록 장애 알림')) return;
  if (thread === e.ts) {
    const lookup = /^회의록 근거 +([가-힣A-Za-z0-9_-][가-힣A-Za-z0-9 _-]{0,59})$/.exec(cmd);
    if (lookup)
      return {
        id: body.event_id,
        actor: e.user,
        thread,
        intent: 'evidence',
        ts: e.ts,
        command: { name: lookup[1] },
      };
    if (cmd.startsWith('회의록 근거')) return;
    const task = taskCommand(cmd);
    if (task)
      return { id: body.event_id, actor: e.user, thread, intent: 'task', ts: e.ts, command: task };
    const command = scheduleCommand(cmd, Math.round(Number(e.ts) * 1000));
    if (command)
      return { id: body.event_id, actor: e.user, thread, intent: 'schedule', ts: e.ts, command };
  }
}

export function privateChannel(c, cfg) {
  if (
    c?.id !== cfg.channel ||
    c.context_team_id !== cfg.team ||
    c.is_private !== true ||
    c.is_member !== true ||
    !(c.is_channel === true || c.is_group === true) ||
    [
      'is_archived',
      'is_shared',
      'is_ext_shared',
      'is_org_shared',
      'is_im',
      'is_mpim',
      'is_pending_ext_shared',
    ].some((k) => c[k] !== false) ||
    c.pending_shared?.length
  )
    return false;
  return true;
}
export function allowed(c, m, cfg, user) {
  return (
    privateChannel(c, cfg) &&
    !!m &&
    !m.response_metadata?.next_cursor &&
    Array.isArray(m.members) &&
    m.members.length > 1 &&
    m.members.every((id) => typeof id === 'string' && /^[UW][A-Z0-9]+$/.test(id)) &&
    new Set(m.members).size === m.members.length &&
    m.members.includes(cfg.bot) &&
    m.members.includes(user) &&
    ('tester' in cfg
      ? m.members.length === 2 && cfg.tester !== cfg.bot && m.members.includes(cfg.tester)
      : m.members.length <= 7)
  );
}
export function snapshot(note, task, cfg) {
  if (
    !inScope(note, task, cfg) ||
    ![note, task].every((p) => p.last_edited_time && p.properties) ||
    note.properties.확정?.checkbox !== true
  )
    return;
  const plain = (arr) =>
    Array.isArray(arr) &&
    arr.length === 1 &&
    arr[0]?.type === 'text' &&
    typeof arr[0].plain_text === 'string'
      ? arr[0].plain_text
      : null;
  const name = plain(Object.values(task.properties).find((p) => p?.type === 'title')?.title);
  const quote = plain(note.properties.결정?.rich_text);
  const before = plain(task.properties.상태?.rich_text);
  if (
    !/^[가-힣A-Za-z0-9 _-]{1,60}$/.test(name ?? '') ||
    !['대기', '진행', '완료'].includes(before) ||
    !quote
  )
    return;
  const after = quote.split(' → ')[1];
  if (!['대기', '진행', '완료'].includes(after) || quote !== name + ' → ' + after) return;
  return {
    name,
    quote,
    before,
    after,
    noteTime: note.last_edited_time,
    taskTime: task.last_edited_time,
  };
}
