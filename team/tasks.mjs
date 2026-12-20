import { isDeepStrictEqual as same } from 'node:util';
import { cfg, notionRequest, member } from './api.mjs';
import { id, matches } from './target.mjs';
const uncertain = '반영 여부 미확인 · 중복 쓰기를 중단했습니다. 같은 스레드에서 결과를 요청하세요.';
const help =
  '업무 브리핑 · 업무 목록 · 업무 조회 API 점검 · 업무 등록 API 점검 · 업무 API 점검 진행으로 변경 (대기/진행/완료)';
const plain = (a) => (a?.length === 1 && a[0].type === 'text' ? a[0].plain_text : null);
const rich = (content) => [{ type: 'text', text: { content } }];
async function read(name) {
  const source = await notionRequest('data_sources/' + cfg.source, undefined, 'GET');
  if (
    id(source.id) !== cfg.source ||
    source.parent?.type !== 'database_id' ||
    id(source.parent.database_id) !== cfg.database ||
    source.archived ||
    source.in_trash ||
    source.properties?.요청키?.type !== 'rich_text'
  )
    throw Error('Invalid source');
  const r = await notionRequest('data_sources/' + cfg.source + '/query', {
    page_size: 100,
    ...(name ? { filter: { property: '이름', title: { equals: name } } } : {}),
  });
  if (
    r.has_more !== false ||
    r.next_cursor != null ||
    !Array.isArray(r.results) ||
    r.results.length > 100
  )
    throw Error('Incomplete task query');
  const rows = [];
  const seen = new Set();
  for (const p of r.results) {
    const key = id(p.id);
    if (!matches(p, key, cfg) || seen.has(key)) throw Error('Invalid or duplicate page');
    seen.add(key);
    if (key === cfg.note) continue;
    const props = p.properties;
    const title = plain(props.이름?.title),
      status = plain(props.상태?.rich_text);
    if (
      !/^[가-힣A-Za-z0-9 _-]{1,60}$/.test(title ?? '') ||
      !['대기', '진행', '완료'].includes(status) ||
      !p.last_edited_time ||
      props.확정?.checkbox !== false ||
      props.결정?.rich_text?.length !== 0 ||
      !Array.isArray(props.요청키?.rich_text) ||
      (name && name !== title)
    )
      throw Error('Unknown task');
    rows.push({
      id: key,
      name: title,
      status,
      time: p.last_edited_time,
      key: plain(props.요청키.rich_text),
    });
  }
  return rows.sort((a, b) => a.id.localeCompare(b.id));
}
const show = (row) => row.name + ' · ' + row.status + ' https://www.notion.so/' + row.id;
function briefing(rows) {
  if (!rows.length) return 'Notion 업무 브리핑 · 등록된 업무가 없습니다.';
  const waiting = rows.filter((r) => r.status === '대기');
  const active = rows.filter((r) => r.status === '진행');
  const open = [...active, ...waiting];
  const summary =
    'Notion 업무 브리핑 · 총 ' +
    rows.length +
    '건\n대기 ' +
    waiting.length +
    '건 · 진행 ' +
    active.length +
    '건 · 완료 ' +
    (rows.length - open.length) +
    '건';
  if (!open.length) return summary + '\n미완료 업무가 없습니다.';
  return [
    summary,
    '미완료 업무',
    ...open.slice(0, 3).map(show),
    ...(open.length > 3 ? ['외 ' + (open.length - 3) + '건 · 업무 목록으로 확인하세요.'] : []),
  ].join('\n');
}

async function unresolved(db) {
  const {
    rows: [r],
  } = await db.query(
    "select exists(select 1 from task_requests where state='writing') or exists(select 1 from proposal where state='writing') as pending",
  );
  return r.pending;
}

async function request(db, e) {
  return (
    await db.query(
      "select *,created>now()-interval '30 minutes' as fresh from task_requests where scope=$1 and thread=$2",
      [e.scope, e.thread],
    )
  ).rows[0];
}
export async function taskCurrent(db, e, s) {
  if (s.state) {
    const p = await request(db, e);
    if (!p || p.state !== s.state || (p.state === 'pending' && !p.fresh)) return false;
  }
  if (s.brief && (await unresolved(db))) return false;
  return same(s.tasks, await read(s.name));
}
export async function taskAction(db, e) {
  if (e.intent === 'preview') return;
  const p = await request(db, e);
  if (!p && e.intent !== 'task') return;
  if (p && p.actor !== e.actor) return '요청자만 처리할 수 있습니다.';
  const c = p?.snapshot.command ?? e.command;
  if (c.op === 'help') return help;
  const state = (v) =>
    db.query('update task_requests set state=$2 where request_key=$1', [p.request_key, v]);
  if (p && !['pending', 'writing', 'applied'].includes(p.state)) return '종료된 업무 제안입니다.';
  if (p?.state === 'pending' && ['reject', 'hold', 'edit'].includes(e.intent)) {
    await state(e.intent === 'reject' ? 'rejected' : 'held');
    return '업무 변경 없이 종료했습니다. 다시 요청하려면 새 멘션을 사용하세요.';
  }
  let rows;
  const reply = (text, state) => ({
    text,
    snapshot: { tasks: rows, name: c.name ?? null, state: state ?? null },
  });
  const reconcile = async () => {
    const row = rows[0];
    if (
      rows.length !== 1 ||
      row.status !== c.status ||
      row.key !== p.request_key ||
      (c.op === 'change' && row.id !== p.snapshot.before.id)
    )
      return uncertain;
    await state('applied');
    return reply('Notion 재조회 확인 · ' + show(row), 'applied');
  };
  try {
    if (c.op === 'brief') {
      if (await unresolved(db))
        return '미확인 · 처리 중인 업무가 있습니다. 기존 승인 스레드에서 결과를 확인하세요.';
      rows = await read();
      return { text: briefing(rows), snapshot: { tasks: rows, name: null, brief: true } };
    }
    rows = await read(c.name);
    if (c.op === 'list' || c.op === 'get')
      return reply(
        rows.length
          ? rows.slice(0, 20).map(show).join('\n') + (rows.length > 20 ? '\n최대 20건 표시' : '')
          : '조회된 업무가 없습니다.',
      );
    if (p && p.state !== 'pending') return await reconcile();
    const before = rows[0] ?? null;
    const create = c.op === 'create';
    if (!p) {
      if (create && rows.length) return '같은 이름의 업무가 있습니다. 업무 조회로 확인하세요.';
      if (!create && rows.length !== 1)
        return '미확인 · 일치하는 업무가 정확히 한 건이어야 합니다.';
      if (before?.id === cfg.task)
        return '회의록 연동 전용 업무입니다. 회의록 반영해줘 명령을 사용하세요.';
      if (before?.status === c.status) return reply('변경 없음 · ' + show(before));
      await db.query(
        'insert into task_requests(scope,thread,actor,event_id,snapshot) values($1,$2,$3,$4,$5)',
        [e.scope, e.thread, e.actor, e.id, { command: c, before }],
      );
    } else if (!p.fresh || rows.length > 1 || !same(before, p.snapshot.before)) {
      await state('stale');
      return '업무 변경 또는 만료로 중단했습니다. 새로 요청하세요.';
    }
    if (e.intent === 'task')
      return reply(
        '업무 ' +
          (create ? '등록' : '수정') +
          ' 제안 · ' +
          c.name +
          ' · ' +
          (before?.status ?? '신규') +
          ' → ' +
          c.status +
          (before ? '\n' + show(before) : '') +
          '\n30분 안에 이 스레드에서 봇을 멘션해 승인 또는 반려하세요.',
        'pending',
      );
    if (e.intent !== 'approve') return '업무 승인 대기 중입니다.';
    const shown = await db.query(
      'select 1 from inbox where id=$1 and sent is not null and response_ts<$2 and received<=$3 and suppressed_at is null',
      [p.event_id, e.event_ts, e.received],
    );
    if (!shown.rowCount) return '제안 전달 후 다시 승인하세요.';
    const active = await db.query(
      "select 1 from task_requests where state='writing' and (snapshot->'command'->>'name'=$1 or snapshot->'before'->>'id'=$2)",
      [c.name, before?.id],
    );
    if (active.rowCount) return uncertain;
    if (!(await member(e.actor))) return '권한 미확인';
    const properties = {
      상태: { rich_text: rich(c.status) },
      요청키: { rich_text: rich(p.request_key) },
    };
    await state('writing');
    try {
      if (create)
        await notionRequest('pages', {
          parent: { type: 'data_source_id', data_source_id: cfg.source },
          properties: { ...properties, 이름: { title: rich(c.name) } },
        });
      else await notionRequest('pages/' + before.id, { properties }, 'PATCH');
    } catch {
      /* Even a lost POST response must be reconciled without replay. */
    }
    try {
      rows = await read(c.name);
      return await reconcile();
    } catch {
      return uncertain;
    }
  } catch {
    return p?.state === 'writing'
      ? uncertain
      : '미확인 · Notion 연결, 속성 및 업무 범위를 확인하세요.';
  }
}
