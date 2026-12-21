import { isDeepStrictEqual } from 'node:util';
import { pool, cfg, member, current, update, slack } from './api.mjs';
import { schedule, validAlert, alertText } from './schedule.mjs';
import { taskAction, taskCurrent } from './tasks.mjs';
import { teamRead, teamCurrent } from './team-read.mjs';
import { calendarAction, calendarCurrent } from './team-write.mjs';
const unknown = '미확인 — 확정 회의록과 업무 상태를 확인해 주세요.';
const uncertain =
  '반영 여부 미확인 — 중복 변경을 막기 위해 재시도하지 않았습니다. 같은 스레드에서 봇을 멘션해 결과를 요청하세요.';
// Responses derived from a page must still match when delivered or retried.
const scoped = (text, snapshot) => ({ text, snapshot });
async function decide(db, e) {
  const key = [cfg.scope, e.thread];
  const {
    rows: [p],
  } = await db.query(
    "select *, created>now()-interval '30 minutes' as fresh from proposal where scope=$1 and thread=$2",
    key,
  );
  const state = (s) =>
    db.query('update proposal set state=$3 where scope=$1 and thread=$2', [...key, s]);
  if (p && p.actor !== e.actor) return '요청자만 처리할 수 있습니다.';
  if (!p && e.intent !== 'preview') return '이 스레드에는 제안이 없습니다.';
  if (e.intent === 'reject' && p.state === 'pending') {
    await state('rejected');
    return '반려했습니다. 업무 변경 없음.';
  }
  if (p && ['rejected', 'stale', 'held', 'revision_requested', 'reissued'].includes(p.state))
    return '종료된 제안입니다. 새 멘션으로 다시 확인하세요.';
  const s = await current();
  if (!p) {
    if (!s) return unknown;
    const {
      rows: [prior],
    } = await db.query(
      'select thread,state,snapshot,review_ts from proposal where scope=$1 and actor=$2 and review_ts is not null order by review_ts desc limit 1',
      [cfg.scope, e.actor],
    );
    if (prior && e.thread <= prior.review_ts)
      return '이전 요청입니다. 새 멘션으로 다시 확인하세요.';
    if (
      prior?.state === 'revision_requested' &&
      (s.name !== prior.snapshot.name ||
        s.after === prior.snapshot.after ||
        !(Date.parse(s.noteTime) > Date.parse(prior.snapshot.noteTime)))
    )
      return '수정 요청 후 변경된 확정 결정이 필요합니다. 업무 변경 없음.';
    // Keep the cutoff for delayed roots even after issuing a replacement.
    await db.query(
      `with issued as (
        insert into proposal(scope,thread,actor,snapshot,state) values($1,$2,$3,$4,$5)
        returning scope,actor
      )
      update proposal p set state='reissued' from issued i
      where p.scope=i.scope and p.actor=i.actor and p.thread=$6
        and p.state in ('held','revision_requested')`,
      [...key, e.actor, s, s.before === s.after ? 'unchanged' : 'pending', prior?.thread],
    );
  }
  const old = p?.snapshot ?? s;
  const evidence =
    '확정 회의록 “' + old.quote + '” · https://www.notion.so/' + cfg.note.replaceAll('-', '');
  if (p?.state === 'writing' || p?.state === 'applied') {
    if (
      s?.name === old.name &&
      s.before === old.after &&
      s.quote === old.quote &&
      s.noteTime === old.noteTime
    ) {
      await state('applied');
      if (e.intent === 'why') return scoped(evidence, s);
      return scoped('재조회 확인 · ' + old.name + ' 상태 ' + old.after, s);
    }
    return uncertain;
  }
  if (!isDeepStrictEqual(old, s) || p?.fresh === false) {
    await state('stale');
    return '원문 또는 업무 변경, 확정 철회 또는 유효기간 만료로 중단했습니다.';
  }
  if (e.intent === 'why') return scoped(evidence, s);
  if (old.before === old.after)
    return scoped(old.name + ' · 변경 없음 (' + old.before + ')\n' + evidence, s);
  if (e.intent === 'preview')
    return scoped(
      old.name +
        ' · ' +
        old.before +
        ' → ' +
        old.after +
        '\n' +
        evidence +
        '\n30분 안에 이 스레드에서 봇을 멘션해 승인, 보류, 수정 요청, 반려 중 하나를 입력하세요.',
      s,
    );
  if (!['approve', 'hold', 'edit'].includes(e.intent)) return '승인 대기 중입니다.';
  const shown = await db.query(
    "select 1 from inbox where scope=$1 and thread=$2 and actor=$3 and intent='preview' and response_ts<$4 and sent is not null and not legacy_hold and suppressed_at is null and received<=$5",
    [...key, e.actor, e.event_ts, e.received],
  );
  if (!shown.rowCount) return '제안이 전달된 다음 다시 요청해 주세요.';
  if (e.intent === 'hold' || e.intent === 'edit') {
    // One scope has one task. Invalidate only this requester's pending copies.
    await db.query(
      `update proposal set state=case when thread=$2 then $4 else 'stale' end,
       review_ts=case when thread=$2 then $5 end
       where scope=$1 and actor=$3 and state='pending'`,
      [...key, e.actor, e.intent === 'hold' ? 'held' : 'revision_requested', e.event_ts],
    );
    return e.intent === 'hold'
      ? '보류했습니다. 업무 변경 없음. 다시 검토하려면 새 메시지에서 회의록 반영을 요청하세요.'
      : '수정 요청을 기록했습니다. 업무 변경 없음. 확정 결정이 수정되면 새 메시지에서 다시 요청하세요.';
  }
  // The legacy scope also ended in the task ID. Changing its parent must
  // not make an unresolved write to that task disappear.
  const active = await db.query(
    "select 1 from proposal where state='writing' and right(replace(lower(scope),'-',''),33)=':' || $1",
    [cfg.task],
  );
  if (active.rowCount) return uncertain;
  // Commit the intent before any external write. Never replay an ambiguous PATCH.
  await state('writing');
  try {
    await update(old.after);
  } catch {
    /* Read back even after a timeout. */
  }
  let actual;
  try {
    actual = await current();
  } catch {
    return uncertain;
  }
  if (
    actual?.name !== old.name ||
    actual.before !== old.after ||
    actual.noteTime !== old.noteTime ||
    actual.quote !== old.quote
  )
    return uncertain;
  await state('applied');
  return scoped('재조회 확인 · ' + old.name + ' 상태 ' + old.after, actual);
}
// Decisions and dispatch share the same lock. A close that commits first wins.
async function pendingEvent(id, run) {
  const db = await pool.connect();
  try {
    await db.query('select pg_advisory_lock(203006)');
    const {
      rows: [e],
    } = await db.query(
      'select * from inbox where id=$1 and scope=$2 and sent is null and sending is null and not legacy_hold and suppressed_at is null',
      [id, cfg.scope],
    );
    if (!e) return false;
    if (!(await member(e.actor))) return await suppress(db, e);
    return await run(db, e);
  } finally {
    db.release(true);
  }
}

async function suppress(db, e) {
  await db.query(
    'update inbox set suppressed_at=now() where id=$1 and scope=$2 and sent is null and sending is null',
    [e.id, e.scope],
  );
  return false;
}

export async function processEvent(id) {
  return pendingEvent(id, async (db, e) => {
    if (!e.reply) {
      if (e.intent === 'schedule') {
        await schedule(db, e);
        return true;
      }
      const reply =
        e.intent === 'notify'
          ? alertText(e.command)
          : e.intent === 'team'
            ? await teamRead(db, e)
            : ((await calendarAction(db, e, member)) ??
              (await taskAction(db, e)) ??
              (await decide(db, e)));
      await db.query('update inbox set reply=$2,reply_snapshot=$3 where id=$1', [
        id,
        typeof reply === 'string' ? reply : reply.text,
        reply.snapshot ?? null,
      ]);
    }
    return true;
  });
}

async function stillCurrent(db, e) {
  const s = e.reply_snapshot;
  if (s.team) return (await teamCurrent(s)) && (await member(e.actor));
  if (s.calendar) return (await calendarCurrent(s)) && (await member(e.actor));
  if (s.tasks) return (await taskCurrent(db, e, s)) && (await member(e.actor));
  if (!isDeepStrictEqual(s, await current()) || !(await member(e.actor))) return false;
  const {
    rows: [p],
  } = await db.query(
    `select state,snapshot from proposal where scope=$1 and thread=$2 and actor=$3
       and (state='applied' or (state in ('pending','unchanged') and created>now()-interval '30 minutes'))`,
    [e.scope, e.thread, e.actor],
  );
  if (!p) return false;
  if (p.state === 'applied') {
    if (
      s.name !== p.snapshot.name ||
      s.before !== p.snapshot.after ||
      s.quote !== p.snapshot.quote ||
      s.noteTime !== p.snapshot.noteTime
    )
      return false;
  } else if (!isDeepStrictEqual(s, p.snapshot)) return false;
  return true;
}

export async function respond(id) {
  return pendingEvent(id, async (db, e) => {
    if (!e.reply) return false;
    const notification = e.intent === 'notify';
    if (notification && !(await validAlert(db, e))) return suppress(db, e);
    if (e.reply_snapshot && !(await stillCurrent(db, e))) return suppress(db, e);
    // The committed claim survives a lost response or a worker exit.
    const claimed = await db.query(
      'update inbox set sending=now() where id=$1 and scope=$2 and sent is null and sending is null and not legacy_hold and suppressed_at is null',
      [id, cfg.scope],
    );
    if (!claimed.rowCount) return false;
    const { ts } = await slack('chat.postMessage', {
      channel: notification && e.command.audience === 'personal' ? e.actor : cfg.channel,
      thread_ts: notification ? undefined : e.thread,
      text: e.reply,
      mrkdwn: false,
      unfurl_links: false,
      unfurl_media: false,
    });
    if (!/^\d{10}\.\d{6}$/.test(ts)) throw Error('Slack receipt missing');
    await db.query('update inbox set sent=now(), sending=null, response_ts=$2 where id=$1', [
      id,
      ts,
    ]);
    return true;
  });
}
