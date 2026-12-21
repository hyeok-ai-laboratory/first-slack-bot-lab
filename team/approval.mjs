import { isDeepStrictEqual } from 'node:util';
import { describe } from './progress.mjs';
import {
  guardWrites,
  linkedStatus,
  pool,
  cfg,
  member,
  current,
  writePage,
  slack,
  channelOnly,
} from './api.mjs';
import { schedule, validAlert, alertText } from './schedule.mjs';
import { taskAction, taskCurrent } from './tasks.mjs';
const progressUnknown = '개발 진행 상황 미확인 · 지정 업무와 GitHub 연결을 확인하세요.';
const unknown = '미확인 — 확정 회의록과 업무 상태를 확인해 주세요.';
const uncertain =
  '반영 여부 미확인 — 중복 변경을 막기 위해 재시도하지 않았습니다. 같은 스레드에서 봇을 멘션해 결과를 요청하세요.';
// Responses derived from a page must still match when delivered or retried.
const scoped = (text, snapshot) => ({ text, snapshot });
function validTime(time) {
  return (
    typeof time === 'string' &&
    /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d{3})?Z$/.test(time) &&
    Number.isFinite(Date.parse(time)) &&
    new Date(time).toISOString() === time.replace(/(:\d\d)Z$/, '$1.000Z')
  );
}
// Store both high water marks in one statement, including when only one
// page responded. An inconsistent revision stays blocked until a newer edit.
async function checkPair(db, pair, unavailable) {
  const observed = (pair ?? []).filter((row) => validTime(row?.edited));
  const result = await db.query(
    `insert into note_guard as g(scope,page,edited,decision)
 select $1,page,edited,decision from jsonb_to_recordset($2::jsonb)
 as r(page text,edited timestamptz,decision text)
 on conflict (scope,page) do update set
 conflicted=g.edited=excluded.edited and (g.conflicted or g.decision is distinct from excluded.decision),
 edited=excluded.edited,decision=excluded.decision
 where g.edited<=excluded.edited returning conflicted`,
    [cfg.scope, JSON.stringify(observed)],
  );
  if (unavailable) return 'unavailable';
  if (observed.length !== 2) return 'invalid';
  if (result.rowCount !== 2) return 'older';
  if (result.rows.some((r) => r.conflicted)) return 'conflict';
  if (observed.some((r) => !r.confirmed)) return 'withdrawn';
  if (observed.some((r) => !r.decision)) return 'invalid';
  if (pair[0].decision !== pair[1].decision) return 'conflict';
}

async function scheduledAccess() {
  return !cfg.tester || member(cfg.tester).catch(() => false);
}

// Caller holds the same session lock as approval and dispatch.
async function collect(db, scheduled = false) {
  const key = cfg.scope;
  // If the worker died mid-read, invalidate earlier proposals before recovering.
  const { rowCount } = await db.query(
    "select 1 from note_sync where scope=$1 and outcome='reading'",
    [key],
  );

  await db.query(
    `insert into note_sync(scope,checked,outcome) values($1,now(),'reading')
    on conflict(scope) do update set checked=now(),outcome='reading'`,
    [key],
  );
  const {
    edited,
    withdrawn,
    unavailable,
    pair,
    evidence: s,
  } = await current().catch(() => ({ unavailable: true }));
  const blocked = cfg.checkNote && (await checkPair(db, pair, unavailable));
  if (cfg.checkNote && !blocked && s) s.checkTime = pair[1].edited;
  let outcome = blocked ?? (unavailable ? 'unavailable' : 'invalid');
  if (validTime(edited)) {
    // Keep the note watermark even when the other page was unavailable.
    const {
      rows: [latest],
    } = await db.query(
      `update note_sync set
      withdrawn=case when newest is null or newest<$2 then $3 else withdrawn or $3 end,
      newest=greatest(newest,$2)
      where scope=$1 and (newest is null or newest<=$2) returning withdrawn`,
      [key, edited, withdrawn],
    );
    if (!latest) outcome = 'older';
    else if (latest.withdrawn) outcome = 'withdrawn';
    else if (s && !blocked) {
      const {
        rows: [version],
      } = await db.query(
        `insert into note_history(scope,edited,decision) values($1,$2,$3)
        on conflict(scope,edited) do update set conflicted=note_history.conflicted or note_history.decision<>excluded.decision
        returning conflicted`,
        [key, edited, s.quote],
      );
      outcome = version.conflicted ? 'conflict' : 'ready';
    }
  }
  if (rowCount && outcome === 'ready') outcome = 'interrupted';
  // A valid document is not a healthy scheduled sample if access changed during the read.
  if (scheduled && outcome === 'ready' && !(await scheduledAccess())) outcome = 'audience';
  if (outcome !== 'ready') await invalidate(db, key);
  else
    await db.query(
      `update proposal set state='stale' where scope=$1 and state in ('pending','unchanged')
    and snapshot is distinct from $2::jsonb`,
      [key, s],
    );
  await db.query(
    `update note_sync set checked=now(),outcome=$2,
    comparable_from=case when $2='ready' then coalesce(comparable_from,newest) end,
    scheduled_at=case when $3 then now() else scheduled_at end,
    scheduled_result=case when $3 then $2 else scheduled_result end where scope=$1`,
    [key, outcome, scheduled],
  );
  // A decision may have loaded a pending row before detecting the interrupted read.
  if (outcome === 'ready') return s;
}
async function invalidate(db, key) {
  await db.query(
    "update proposal set state='stale' where scope=$1 and state in ('pending','unchanged')",
    [key],
  );
}
export async function scheduledCollection() {
  if (!cfg) throw Error('Receiver not initialized');
  const db = await pool.connect();
  try {
    await db.query('select pg_advisory_lock(203006)');
    if (!(await scheduledAccess())) {
      await db.query(
        `insert into note_sync(scope,checked,outcome,scheduled_at,scheduled_result)
        values($1,now(),'audience',now(),'audience')
        on conflict(scope) do update set checked=now(),outcome='audience',scheduled_at=now(),scheduled_result='audience',comparable_from=null`,
        [cfg.scope],
      );
      await invalidate(db, cfg.scope);
      return false;
    }
    return Boolean(await collect(db, true));
  } finally {
    db.release(true);
  }
}

function citation(s) {
  const primary =
    '확정 회의록 “' + s.quote + '” · https://www.notion.so/' + cfg.note.replaceAll('-', '');
  return cfg.checkNote
    ? primary +
        ' · ' +
        s.noteTime +
        '\n일치한 대조 회의록 · https://www.notion.so/' +
        cfg.checkNote +
        ' · ' +
        s.checkTime
    : primary;
}

function datedCitation(s) {
  return cfg.checkNote ? citation(s) : citation(s) + ' · ' + s.noteTime;
}

async function answer(db, intent, s) {
  const source = datedCitation(s);
  if (intent === 'why') return source + '\n변경 사유 미확인 · 결정 내용만 확인했습니다.';
  // Never skip over a different task or a gap to find a more convenient match.
  const {
    rows: [previous],
  } = await db.query(
    `select h.edited,h.decision,h.conflicted from note_history h join note_sync n using(scope)
     where h.scope=$1 and n.outcome='ready' and n.newest=$2
       and h.edited>=n.comparable_from and h.edited<n.newest
     order by h.edited desc limit 1`,
    [cfg.scope, s.noteTime],
  );
  const before = ['대기', '진행', '완료'].find(
    (status) => previous?.decision === s.name + ' → ' + status,
  );
  if (!before || previous.conflicted) return source + '\n직전 확정 결정 미확인';
  const difference = before === s.after ? '결정 동일' : before + ' → ' + s.after;
  return (
    source +
    '\n직전 수집 버전과 비교 · ' +
    difference +
    ' (이전 ' +
    previous.edited.toISOString() +
    ')'
  );
}

// Read-only questions never create proposals. Follow-ups must refer to a delivered answer.
async function readEvidence(db, e) {
  if (e.intent === 'evidence') {
    const current = await collect(db);
    if (!current || current.name !== e.command?.name) return;
    return scoped(datedCitation(current), { lookup: e.id, evidence: current });
  }
  if (e.intent !== 'why' && e.intent !== 'history') return;
  const { rows } = await db.query(
    `select id,command,reply_snapshot from inbox where scope=$1 and thread=$2 and actor=$3
       and event_ts=thread and intent='evidence' and receipt_verified and sent is not null
       and response_ts<$4 and suppressed_at is null and not legacy_hold limit 2`,
    [e.scope, e.thread, e.actor, e.event_ts],
  );
  if (rows.length !== 1 || rows[0].reply_snapshot?.lookup !== rows[0].id) return;
  const root = rows[0];
  const current = await collect(db);
  if (
    !current ||
    current.name !== root.command?.name ||
    !isDeepStrictEqual(current, root.reply_snapshot.evidence)
  )
    return;
  return scoped(await answer(db, e.intent, current), root.reply_snapshot);
}

async function readProgress(db) {
  const evidence = await collect(db);
  if (!evidence) return;
  const status = await linkedStatus().catch(() => undefined);
  if (!status) return;
  return scoped(describe(evidence.before, status), { evidence, status });
}

function matchesApplied(s, old) {
  return (
    !!s &&
    s.name === old.name &&
    s.before === old.after &&
    s.quote === old.quote &&
    s.noteTime === old.noteTime &&
    s.checkTime === old.checkTime
  );
}
async function decide(db, e) {
  if (e.intent === 'evidence') return (await readEvidence(db, e)) ?? unknown;
  if (e.intent === 'collect')
    return (await collect(db)) ? '요청 시점에 확정 회의록 수집 완료. 업무 변경 없음.' : unknown;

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
  if (!p && (e.intent === 'why' || e.intent === 'history'))
    return (await readEvidence(db, e)) ?? unknown;
  if (!p && e.intent !== 'preview') return '이 스레드에는 제안이 없습니다.';
  if (e.intent === 'reject' && p.state === 'pending') {
    await state('rejected');
    return '반려했습니다. 업무 변경 없음.';
  }
  if (p && ['rejected', 'stale', 'held', 'revision_requested', 'reissued'].includes(p.state))
    return '종료된 제안으로 처리를 중단했습니다. 새 멘션으로 다시 확인하세요.';
  const s = await collect(db);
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
  if (p?.state === 'writing' || p?.state === 'applied') {
    if (matchesApplied(s, old)) {
      await state('applied');
      if (e.intent === 'why' || e.intent === 'history')
        return scoped(await answer(db, e.intent, s), s);
      return scoped('재조회 확인 · ' + old.name + ' 상태 ' + old.after, s);
    }
    return uncertain;
  }
  if (!isDeepStrictEqual(old, s) || p?.fresh === false) {
    await state('stale');
    return '원문 또는 업무 변경, 확정 철회 또는 유효기간 만료로 중단했습니다.';
  }
  if (e.intent === 'why' || e.intent === 'history') return scoped(await answer(db, e.intent, s), s);
  const evidence = citation(s);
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
    "select 1 from inbox where scope=$1 and thread=$2 and actor=$3 and intent='preview' and response_ts<$4 and receipt_verified and sent is not null and not legacy_hold and suppressed_at is null and received<=$5",
    [...key, e.actor, e.event_ts, e.received],
  );
  if (!shown.rowCount) return '새 멘션으로 제안을 요청하고 제안이 전달된 다음 다시 확인해 주세요.';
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
  const properties = { 상태: { rich_text: [{ type: 'text', text: { content: old.after } }] } };
  if (!(await writePage(e.actor, cfg.task, { properties }, state))) return false;
  let actual;
  try {
    actual = await collect(db);
  } catch {
    return uncertain;
  }
  if (!matchesApplied(actual, old)) return uncertain;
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
    const check = member(e.actor);
    const authorized =
      e.intent === 'approve' && !e.reply ? await check.catch(() => false) : await check;
    if (!authorized) return await suppress(db, e);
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

const switches = new Map([
  [
    'watch_on',
    '이 스레드에서 회의록 조회 장애와 복구를 알립니다. 중지하려면 새 메시지에서 봇을 멘션해 회의록 장애 알림 끄기를 입력하세요.',
  ],
  ['watch_off', '회의록 장애 알림을 껐습니다.'],
]);
const notices = new Map([
  ['urgent', '긴급 · 회의록 또는 연결 업무를 조회할 수 없습니다.'],
  ['recovery', '복구 · 확정 회의록과 연결 업무를 다시 확인했습니다.'],
]);

// Processing is serialized with collection and dispatch. Never let a delayed
// request override a newer switch, even if delivered after a restart.
async function switchWatch(db, e) {
  const result = await db.query(
    `insert into note_watch(scope,request_id,event_ts) values($1,$2,$3)
 on conflict(scope) do update set request_id=excluded.request_id,event_ts=excluded.event_ts,
 occurrence=null,failing=false where note_watch.event_ts<excluded.event_ts
 or note_watch.request_id=excluded.request_id`,
    [e.scope, e.id, e.event_ts],
  );
  if (!result.rowCount) return suppress(db, e);
  await db.query('update inbox set reply=$2 where id=$1', [e.id, switches.get(e.intent)]);
  return true;
}

async function noticeCurrent(db, e) {
  if (e.reply !== notices.get(e.intent)) return false;
  const eligible = async () =>
    (
      await db.query(
        `select 1 from note_watch w
 join inbox i on w.request_id=i.id and w.scope=i.scope
 join note_sync n on n.scope=w.scope
 where w.scope=$1 and i.actor=$2 and i.thread=$3
 and i.intent='watch_on' and i.sent is not null and i.receipt_verified
 and not i.legacy_hold and i.suppressed_at is null
 and $4=$5::text||':'||w.occurrence
 and (($5='urgent' and w.failing and n.outcome='unavailable') or
      ($5='recovery' and not w.failing and n.outcome='ready' and exists(
        select 1 from inbox where id='urgent:'||w.occurrence and intent='urgent'
        and scope=w.scope and thread=i.thread and actor=i.actor
        and receipt_verified and sent is not null and not legacy_hold and suppressed_at is null)))`,
        [e.scope, e.actor, e.thread, e.id, e.intent],
      )
    ).rowCount > 0;
  if (!(await eligible())) return false;
  await collect(db);
  return (await eligible()) && (await member(e.actor));
}

export async function processEvent(id) {
  return pendingEvent(id, async (db, e) => {
    if (!e.reply) {
      if (guardWrites && e.intent === 'approve') {
        // Recheck under the decision lock even if the admission trigger was disabled.
        const allowed = await db.query(
          `select 1 from public.bot_write_control
          where singleton and scope=$2 and not paused and public.approval_guard_ready()
            and $1::numeric > extract(epoch from changed_at)
            and $1::numeric <= extract(epoch from clock_timestamp())`,
          [e.event_ts, e.scope],
        );
        if (!allowed.rowCount) {
          await db.query(
            "update inbox set reply='승인 중지 또는 전환으로 이 요청을 실행하지 않습니다. 기존 반영 여부는 결과로 확인하세요.' where id=$1",
            [id],
          );
          return true;
        }
      }
      if (switches.has(e.intent)) return switchWatch(db, e);
      if (notices.has(e.intent)) {
        await db.query('update inbox set reply=$2 where id=$1', [e.id, notices.get(e.intent)]);
        return true;
      }
      if (e.intent === 'schedule') {
        await schedule(db, e, channelOnly);
        return true;
      }
      const reply =
        e.intent === 'progress'
          ? ((await readProgress(db)) ?? progressUnknown)
          : e.intent === 'notify'
            ? alertText(e.command)
            : ((await taskAction(db, e)) ?? (await decide(db, e)));
      if (reply === false) return suppress(db, e);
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
  if (e.intent === 'progress' || e.intent === 'evidence' || s.lookup) {
    const fresh = e.intent === 'progress' ? await readProgress(db) : await readEvidence(db, e);
    return (
      fresh?.text === e.reply && isDeepStrictEqual(s, fresh.snapshot) && (await member(e.actor))
    );
  }
  if (s.tasks) return (await taskCurrent(db, e, s)) && (await member(e.actor));
  if (!isDeepStrictEqual(s, await collect(db)) || !(await member(e.actor))) return false;
  const {
    rows: [p],
  } = await db.query(
    `select state,snapshot from proposal where scope=$1 and thread=$2 and actor=$3
       and (state='applied' or (state in ('pending','unchanged') and created>now()-interval '30 minutes'))`,
    [e.scope, e.thread, e.actor],
  );
  if (!p) return false;
  // An intervening failed collection can break continuity even for an applied proposal.
  if (e.intent === 'history' && e.reply !== (await answer(db, e.intent, s))) return false;
  if (p.state === 'applied') {
    if (!matchesApplied(s, p.snapshot)) return false;
  } else if (!isDeepStrictEqual(s, p.snapshot)) return false;
  return true;
}

export async function respond(id) {
  return pendingEvent(id, async (db, e) => {
    if (!e.reply) return false;
    if (channelOnly && e.intent === 'schedule' && !e.channel_checked) return suppress(db, e);
    if (switches.has(e.intent)) {
      const current = await db.query('select 1 from note_watch where scope=$1 and request_id=$2', [
        e.scope,
        e.id,
      ]);
      if (!current.rowCount || e.reply !== switches.get(e.intent)) return suppress(db, e);
    }
    if (notices.has(e.intent) && !(await noticeCurrent(db, e))) return suppress(db, e);
    const notification = e.intent === 'notify';
    if (notification && !(await validAlert(db, e, channelOnly))) return suppress(db, e);
    if (e.intent === 'evidence' && !e.reply_snapshot && e.reply !== unknown) return suppress(db, e);
    if (e.intent === 'progress' && !e.reply_snapshot && e.reply !== progressUnknown)
      return suppress(db, e);
    if (e.reply_snapshot && !(await stillCurrent(db, e))) return suppress(db, e);
    // The committed claim survives a lost response or a worker exit.
    const claimed = await db.query(
      `update inbox set sending=now() where id=$1 and scope=$2 and sent is null and sending is null and not legacy_hold and suppressed_at is null
      and (intent<>'progress' or (received>statement_timestamp()-interval '5 minutes' and received<=statement_timestamp()))`,
      [id, cfg.scope],
    );
    if (!claimed.rowCount) return e.intent === 'progress' ? suppress(db, e) : false;
    const destination = notification && e.command.audience === 'personal' ? e.actor : cfg.channel;
    const { ts, channel } = await slack('chat.postMessage', {
      channel: destination,
      thread_ts: notification ? undefined : e.thread,
      text: e.reply,
      mrkdwn: false,
      unfurl_links: false,
      unfurl_media: false,
    });
    if (channel !== destination || typeof ts !== 'string' || !/^\d{10}\.\d{6}$/.test(ts))
      throw Error('Slack receipt not verified');
    await db.query(
      'update inbox set sent=now(), sending=null, receipt_verified=true, response_ts=$2 where id=$1',
      [id, ts],
    );
    return true;
  });
}
