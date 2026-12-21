import { configured, collect, active, parent, digest, fields } from './team-source.mjs';
import { localTime, windowFor } from './calendar.mjs';
import { id } from './target.mjs';
export const dayOf = (s) => (s?.length === 10 ? s : s ? localTime(Date.parse(s)).slice(0, 10) : '');
export const safe = (s) => s.replace(/[<>\n\r]/g, ' ').slice(0, 96);
export const when = (s) => (s?.length === 10 ? s : s ? localTime(Date.parse(s)) : '날짜 미정');
export function teamCommand(input) {
  const q = input
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/(?: 알려줘| 보여줘| 조회| 목록)$/, '');
  if (q === '도움말' || q === '사용법') return { kind: '도움말' };
  if (q === '동기화 상태' || q === '수집 상태') return { kind: '동기화' };
  const search = q.match(/^(?:자료 검색|문서 검색|노션 검색) (.{1,60})$/);
  if (search) return { kind: '검색', term: search[1] };
  if (/^(최근 변경|새 페이지|변경 내역)$/.test(q)) return { kind: '변경' };
  const m = q.match(
    /^(?:노션 |팀 )?(?:(내|그룹 [가-힣A-Za-z0-9_-]{1,24}) )?(?:(오늘|내일|이번 주|이번주|이번 달|이번달|기한 초과) )?(캘린더|투두|할 일|할일|목표|회의록|프로젝트|자료|노션 일정|팀 일정)$/,
  );
  if (m)
    return {
      kind:
        { '할 일': '투두', 할일: '투두', '노션 일정': '캘린더', '팀 일정': '캘린더' }[m[3]] ?? m[3],
      filter: m[1] ?? '',
      period: m[2]?.replace('이번주', '이번 주').replace('이번달', '이번 달') ?? '',
    };
  if (/^(노션|팀) (오늘 |내일 |이번 주 )?일정$/.test(q))
    return teamCommand(q.replace('일정', '캘린더'));
}
export function assigned(filter, actor, people) {
  if (!filter) return [];
  if (filter === '내') return people[actor] ? [people[actor].notion] : null;
  const group = filter.replace(/^그룹 /, '');
  const ids = Object.values(people)
    .filter((v) => v.groups.includes(group))
    .map((v) => v.notion);
  return ids.length ? [...new Set(ids)].sort() : null;
}
export function select(rows, c, actors, now) {
  const today = localTime(now).slice(0, 10);
  const [start, end] = windowFor(c.period, now);
  const from = localTime(c.period === '이번 주' ? end - 7 * 86400000 : start).slice(0, 10);
  const to = localTime(end).slice(0, 10);
  return rows
    .filter((r) => {
      if (actors.length && !r.people.some((p) => actors.includes(p))) return false;
      if (c.kind === '검색')
        return [r.name, r.text, r.detail, ...r.tags]
          .join(' ')
          .toLowerCase()
          .includes(c.term.toLowerCase());
      if (c.kind === '변경' || c.kind === '자료') return true;
      if (c.kind === '투두') {
        if (!['목표', '프로젝트'].includes(r.kind) || r.done) return false;
      } else if ((c.kind === '캘린더' ? '일정' : c.kind) !== r.kind) return false;
      if (!c.period) return true;
      const a = dayOf(r.start ?? r.end),
        b = dayOf(r.end ?? r.start);
      if (!a) return false;
      if (c.period === '기한 초과') return !r.done && b < today;
      if (c.period === '이번 달')
        return a.slice(0, 7) <= today.slice(0, 7) && b.slice(0, 7) >= today.slice(0, 7);
      return a < to && b >= from;
    })
    .sort((a, b) =>
      ['변경', '자료', '검색', '회의록'].includes(c.kind)
        ? b.edited.localeCompare(a.edited)
        : (a.start ?? a.end ?? 'z').localeCompare(b.start ?? b.end ?? 'z'),
    );
}
export async function refresh(pool, scope, s) {
  const key = [scope, s.key];
  try {
    const prev =
      (await pool.query('select docs from team_cache where scope=$1 and source=$2', key)).rows[0]
        ?.docs ?? [];
    const docs = await collect(s, prev);
    await pool.query(
      'insert into team_cache(scope,source,docs,observed,ok) values($1,$2,$3,now(),true) on conflict(scope,source) do update set docs=excluded.docs,observed=now(),ok=true',
      [...key, JSON.stringify(docs)],
    );
    return docs.length;
  } catch (err) {
    await pool.query('update team_cache set ok=false where scope=$1 and source=$2', key);
    throw err;
  }
}
export function startSync(pool, scope) {
  let s;
  try {
    s = configured();
  } catch {
    console.warn('Team settings invalid');
  }
  if (!s) return () => {};
  let busy = false;
  const run = async () => {
    if (busy) return;
    busy = true;
    try {
      await refresh(pool, scope, s);
    } catch {
      console.warn('Team sync incomplete');
    } finally {
      busy = false;
    }
  };
  void run();
  const timer = setInterval(run, 300000);
  return () => clearInterval(timer);
}
const help =
  '팀 자료 · 최근 변경 · 자료 검색 키워드 · 회의록 목록 · 프로젝트 · 목표 · 투두 · 오늘 캘린더 · 내 투두 · 그룹 개발 캘린더 · 동기화 상태\nNotion 일정은 “노션 일정 내일 오후 3시 회의 등록해줘” 또는 “노션 일정 내일 오후 4시 회의 변경해줘” 후 같은 스레드에서 봇 멘션과 승인\n개인 알림은 “5분 뒤 알림줘”, Slack 예약은 “내일 오후 3시 회의 등록해줘”';
export async function teamRead(db, e, s = configured()) {
  const c = e.command;
  if (c.kind === '도움말') return help;
  if (!s) return '팀 자료 연결 미설정';
  const row = (
    await db.query(
      "select docs,observed from team_cache where scope=$1 and source=$2 and ok and observed>now()-interval '12 minutes'",
      [e.scope, s.key],
    )
  ).rows[0];
  if (!row) return '팀 자료 미확인 · 동기화 중이거나 접근 권한 확인이 필요합니다.';
  const stamp = localTime(row.observed.getTime());
  if (c.kind === '동기화') return '최근 수집 ' + stamp + ' KST · ' + row.docs.length + '페이지';
  const actors = assigned(c.filter, e.actor, s.people);
  if (!actors) return '사용자 또는 그룹 미연결 · 관리자에게 매칭을 요청하세요.';
  const matches = select(row.docs, c, actors, Date.now());
  const shown = matches.slice(0, 8);
  return {
    text:
      c.kind +
      ' ' +
      matches.length +
      '건 · ' +
      stamp +
      ' KST 기준' +
      (matches.length > 8 ? ' · 상위 8건' : '') +
      shown
        .map(
          (r) =>
            '\n' +
            [
              r.kind,
              safe(r.name) || '제목 없음',
              r.start || r.end ? when(r.start ?? r.end) : '',
              r.end && r.start ? '~ ' + when(r.end) : '',
              safe(r.status),
              c.kind === '변경' ? when(r.edited) : '',
              'https://www.notion.so/' + r.id,
            ]
              .filter(Boolean)
              .join(' · '),
        )
        .join(''),
    snapshot: {
      team: s.key,
      refs: shown.map((r) => [r.id, r.parent, r.edited, digest(fieldsFor(r))]),
    },
  };
}
function fieldsFor({ name, start, end, people, status, tags, detail }) {
  return { name, start, end, people, status, tags, detail };
}
export async function teamCurrent(snapshot, s = configured()) {
  if (!s || snapshot.team !== s.key) return false;
  for (const [key, container, edited, hash] of snapshot.refs) {
    const p = await s.api('pages/' + key);
    if (
      !active(p) ||
      id(p.id) !== key ||
      parent(p) !== container ||
      p.last_edited_time !== edited ||
      digest(fields(p)) !== hash
    )
      return false;
  }
  return true;
}
