import { isDeepStrictEqual as same } from 'node:util';
import { id } from './target.mjs';
import { configured, database, list, parent, active, fields } from './team-source.mjs';
import { assigned, when, safe } from './team-read.mjs';
import { localTime, scheduleCommand } from './calendar.mjs';

export function calendarCommand(text, now) {
  const m = text
    .trim()
    .match(
      /^(?:(내|그룹 [가-힣A-Za-z0-9_-]{1,24}) )?(?:노션 일정|팀 일정|캘린더) (.+?)\s+(등록|추가|변경|수정)(?:해)?\s*(?:줘요?|주세요)?[.!?]?$/,
    );
  if (!m) return;
  const c = scheduleCommand(
    m[2].replace(/(시|분|:\d\d)(?:으로|로)(?= |$)/, '$1') + ' 일정 등록해줘',
    now,
  );
  if (c?.action !== 'create' || c.repeat || !c.title || safe(c.title) !== c.title || c.at % 60000)
    return { invalid: true };
  return { name: c.title, at: c.at, filter: m[1] ?? '', create: ['등록', '추가'].includes(m[3]) };
}
const writer = (s) => (path, data, method) => s.api(path, data, method, true);
async function lookup(s, name) {
  const api = writer(s),
    db = s.roots[5];
  const src = await database(api, db, s.roots[6]);
  const source = id(src.id);
  const p = src.properties;
  if (p.이름?.type !== 'title' || p.날짜?.type !== 'date' || p.사람?.type !== 'people')
    throw Error('Calendar schema');
  const rows = await list(api, 'data_sources/' + source + '/query', {
    filter: { property: '이름', title: { equals: name } },
  });
  const matches = rows.map((row) => {
    const f = fields(row);
    if (
      row.object !== 'page' ||
      !active(row) ||
      parent(row) !== source ||
      id(row.parent.database_id) !== db ||
      !row.last_edited_time ||
      f.name !== name
    )
      throw Error('Calendar scope');
    return {
      page: id(row.id),
      edited: row.last_edited_time,
      start: f.start,
      end: f.end,
      people: f.people,
    };
  });
  return { source, matches };
}
export async function calendarCurrent(p, s = configured()) {
  if (!s || p.calendar !== s.key) return false;
  const { source, matches } = await lookup(s, p.name);
  return source === p.source && same(matches, p.before ? [p.before] : []);
}
const uncertain =
  '반영 미확인 · 자동 재전송 중지. Notion을 확인하고 이 스레드에서 봇을 멘션해 결과를 요청하세요.';
async function verify(db, key, s, p) {
  const { source, matches } = await lookup(s, p.name);
  const row = matches[0];
  if (
    source !== p.source ||
    matches.length !== 1 ||
    !row.start ||
    row.end ||
    Date.parse(row.start) !== p.at ||
    !same(row.people, p.people) ||
    (p.before && p.before.page !== row.page)
  )
    return uncertain;
  await db.query(
    "update calendar_requests set state='confirmed' where scope=$1 and thread=$2",
    key,
  );
  return {
    text:
      'Notion 재조회 확인 · ' +
      p.name +
      ' · ' +
      when(row.start) +
      ' KST · https://www.notion.so/' +
      row.page,
    snapshot: { calendar: s.key, name: p.name, source, before: row },
  };
}
// Called under the shared inbox lock. Persist the claim before any external write.
export async function calendarAction(db, e, member, s = configured()) {
  const key = [e.scope, e.thread];
  if (e.intent === 'calendar') {
    const c = e.command;
    if (!s) return '일정 연결 미설정';
    if (c.invalid)
      return '날짜와 시각, 제목을 확인하세요. 예시 “노션 일정 내일 오후 3시 회의 추가해줘”';
    const actors = assigned(c.filter, e.actor, s.people);
    if (!actors) return '사용자 또는 그룹 미연결';
    const { source, matches } = await lookup(s, c.name);
    const before = matches[0] ?? null;
    if (matches.length !== (c.create ? 0 : 1) || before?.end)
      return '추가하려면 같은 제목이 없어야 하고, 수정은 제목이 일치하는 단일 시점 일정 한 건만 가능합니다.';
    const people = actors.length ? actors : (before?.people ?? []);
    const p = { calendar: s.key, name: c.name, at: c.at, before, source, people };
    const saved = await db.query(
      'insert into calendar_requests(scope,thread,actor,event_id,snapshot) values($1,$2,$3,$4,$5) on conflict do nothing returning snapshot',
      [...key, e.actor, e.id, p],
    );
    if (!saved.rowCount) return '기존 요청입니다. 새 멘션으로 다시 요청하세요.';
    return {
      snapshot: p,
      text:
        'Notion 일정 · ' +
        p.name +
        ' · ' +
        (before ? when(before.start) : '신규') +
        ' → ' +
        localTime(p.at) +
        ' KST · ' +
        (c.filter
          ? c.filter + ' 담당자 지정 ' + people.length + '명'
          : before
            ? '담당자 유지'
            : '담당자 미지정') +
        '\n30분 안에 요청자가 이 스레드에서 봇을 멘션하고 승인, 보류 또는 반려를 입력하세요.',
    };
  }
  if (!['approve', 'reject', 'hold', 'edit', 'result', 'why'].includes(e.intent)) return;
  const r = (
    await db.query(
      "select r.*, i.response_ts, r.created>now()-interval '30 minutes' as fresh from calendar_requests r join inbox i on i.id=r.event_id and i.scope=r.scope where r.scope=$1 and r.thread=$2",
      key,
    )
  ).rows[0];
  if (!r) return;
  const p = r.snapshot;
  if (
    r.actor !== e.actor ||
    !s ||
    s.key !== p.calendar ||
    !r.response_ts ||
    !e.event_ts ||
    e.event_ts <= r.response_ts
  )
    return '요청자와 승인 시점 또는 연결 설정을 확인하세요.';
  if (r.state !== 'pending') {
    if (e.intent === 'result' && ['writing', 'confirmed'].includes(r.state))
      return verify(db, key, s, p);
    return '이미 처리한 일정 요청입니다. 결과를 확인하세요.';
  }
  if (['result', 'why'].includes(e.intent)) return '일정 승인 대기 중';
  if (
    e.intent !== 'approve' ||
    !r.fresh ||
    p.at <= Date.now() ||
    !(await calendarCurrent(p, s)) ||
    !(await member(e.actor))
  ) {
    await db.query("update calendar_requests set state='closed' where scope=$1 and thread=$2", key);
    return '미반영으로 종료했습니다. 필요하면 최신 일정으로 다시 요청하세요.';
  }
  if (
    !(
      await db.query(
        `update calendar_requests r set state='writing'
          where scope=$1 and thread=$2 and state='pending' and created>now()-interval '30 minutes'
          and not exists (select 1 from calendar_requests other where other.state='writing'
            and other.snapshot->>'source'=r.snapshot->>'source'
            and (lower(other.snapshot->>'name')=lower(r.snapshot->>'name')
              or other.snapshot#>>'{before,page}'=r.snapshot#>>'{before,page}'))
          returning thread`,
        key,
      )
    ).rowCount
  )
    return uncertain;
  const props = { 날짜: { date: { start: new Date(p.at).toISOString() } } };
  if (!same(p.people, p.before?.people ?? []))
    props.사람 = { people: p.people.map((id) => ({ id })) };
  try {
    if (p.before) await writer(s)('pages/' + p.before.page, { properties: props }, 'PATCH');
    else
      await writer(s)(
        'pages',
        {
          parent: { type: 'data_source_id', data_source_id: p.source },
          properties: { ...props, 이름: { title: [{ type: 'text', text: { content: p.name } }] } },
        },
        'POST',
      );
  } catch {
    /* Unknown response. Only inspect the resulting state. */
  }
  try {
    return await verify(db, key, s, p);
  } catch {
    return uncertain;
  }
}
