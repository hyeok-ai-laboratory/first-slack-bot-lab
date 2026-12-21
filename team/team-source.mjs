import { setTimeout as delay } from 'node:timers/promises';
import { id } from './target.mjs';
import { readFileSync } from 'node:fs';
import { readSettings } from './target.mjs';
import { createHash } from 'node:crypto';
export const digest = (o) => createHash('sha256').update(JSON.stringify(o)).digest('hex');
export function source(settings) {
  if (!settings.TEAM_READER) return;
  const roots = JSON.parse(settings.TEAM_ROOTS);
  if (
    roots.length !== 7 ||
    new Set(roots.map(id)).size !== 7 ||
    !roots.every((k) => k === id(k) && k)
  )
    throw Error('Invalid team roots');
  if (
    !settings.TEAM_CALENDAR ||
    new Set([settings.TEAM_CALENDAR, settings.TEAM_READER, settings.NOTION_TOKEN]).size !== 3
  )
    throw Error('Separate connections required');
  const people = JSON.parse(settings.TEAM_PEOPLE ?? '{}');
  for (const [actor, v] of Object.entries(people)) {
    if (
      !/^U[A-Z0-9]+$/.test(actor) ||
      !id(v.notion) ||
      !Array.isArray(v.groups) ||
      !v.groups.every((g) => /^[가-힣A-Za-z0-9_-]{1,24}$/.test(g))
    )
      throw Error('Invalid team assignment');
    v.notion = id(v.notion);
  }
  const key = digest([roots, people, settings.TEAM_READER, settings.TEAM_CALENDAR]);
  let next = 0;
  async function api(path, data, method = data ? 'POST' : 'GET', write = false) {
    if (!write && method !== 'GET' && !/^data_sources\/[a-f0-9]+\/query$/.test(path))
      throw Error('Read only');
    const wait = Math.max(next - Date.now(), 0);
    next = Date.now() + wait + 370;
    await delay(wait);
    const res = await fetch('https://api.notion.com/v1/' + path, {
      method,
      signal: AbortSignal.timeout(12000),
      redirect: 'error',
      headers: {
        Authorization: 'Bearer ' + (write ? settings.TEAM_CALENDAR : settings.TEAM_READER),
        'Content-Type': 'application/json',
        'Notion-Version': '2025-09-03',
      },
      body: data && JSON.stringify(data),
    });
    if (!res.ok) throw Error('Notion ' + res.status);
    return res.json();
  }
  return { roots, key, api, people };
}
export function configured() {
  if (process.env.LAB_MOCK === '1') return;
  return source(readSettings(readFileSync('/run/secrets/team', 'utf8')));
}
export const plain = (arr) => (arr ?? []).map((t) => t.plain_text ?? '').join('');
export const active = (p) => !!id(p?.id) && p.archived === false && p.in_trash === false;
export const parent = (p) => id(p.parent?.[p.parent?.type]);
export async function list(api, path, query) {
  let cursor,
    out = [];
  do {
    const page = query
      ? await api(path, { ...query, start_cursor: cursor })
      : await api(path + (cursor ? '?start_cursor=' + encodeURIComponent(cursor) : ''));
    if (
      !Array.isArray(page.results) ||
      typeof page.has_more !== 'boolean' ||
      (page.has_more && !page.next_cursor)
    )
      throw Error('Incomplete page');
    out.push(...page.results);
    cursor = page.has_more ? page.next_cursor : null;
    if (out.length > 3000) throw Error('Collection size limit');
  } while (cursor);
  return out;
}
export async function database(api, db, home) {
  const meta = await api('databases/' + db);
  if (
    meta.object !== 'database' ||
    !active(meta) ||
    id(meta.id) !== db ||
    (home ? parent(meta) !== home : meta.parent?.type !== 'workspace') ||
    meta.data_sources?.length !== 1
  )
    throw Error('Database scope');
  const key = id(meta.data_sources[0].id);
  const src = await api('data_sources/' + key);
  if (!key || !active(src) || id(src.id) !== key || parent(src) !== db) throw Error('Source scope');
  return src;
}
export function fields(p) {
  const props = Object.values(p.properties);
  const value = (k) => props.find((v) => v.type === k)?.[k];
  const people = value('people');
  if (props.some((v) => v.has_more)) throw Error('Truncated property');
  const date =
    p.properties.날짜?.date ??
    p.properties.마감일?.date ??
    p.properties.시작일?.date ??
    value('date');
  return {
    name: plain(value('title')),
    start: date?.start ?? null,
    end: date?.end ?? p.properties.종료일?.date?.end ?? p.properties.종료일?.date?.start ?? null,
    people: (people ?? [])
      .map((u) => id(u.id))
      .filter(Boolean)
      .sort(),
    status: value('status')?.name ?? '',
    tags: (value('multi_select') ?? []).map((x) => x.name),
    detail: props
      .filter((v) => v.type === 'rich_text')
      .map((v) => plain(v.rich_text))
      .join(' ')
      .slice(0, 10000),
  };
}
export async function collect({ roots, api }, previous = []) {
  const out = [],
    seen = new Set(),
    cache = new Map(previous.map((r) => [r.id, r]));
  async function visit(p, kind, container, ancestors = [], complete = []) {
    const k = id(p.id);
    if (
      !active(p) ||
      p.object !== 'page' ||
      !p.last_edited_time ||
      (!container ? p.parent.type !== 'workspace' : parent(p) !== container)
    )
      throw Error('Page scope');
    if (seen.has(k)) return;
    seen.add(k);
    const row = {
      done: complete.includes(p.properties.상태?.status?.id),
      id: k,
      kind,
      parent: container,
      ancestors,
      edited: p.last_edited_time,
      ...fields(p),
    };
    const old = cache.get(k);
    async function blocks(key) {
      let text = '',
        children = [];
      for (const b of await list(api, 'blocks/' + key + '/children')) {
        if (!active(b) || parent(b) !== key) throw Error('Block scope');
        if (b.type === 'child_page') {
          children.push({ key: id(b.id), parent: key });
          continue;
        }
        if (b.type === 'child_database' || b.type === 'synced_block' || b.type === 'link_to_page')
          continue;
        text += plain(b[b.type]?.rich_text) + '\n';
        if (b.has_children) {
          const sub = await blocks(id(b.id));
          text += sub.text;
          children.push(...sub.children);
        }
      }
      return { text: text.slice(0, 60000), children };
    }
    const body =
      old && old.edited === row.edited && old.parent === container ? old : await blocks(k);
    row.text = body.text;
    row.children = body.children;
    out.push(row);
    for (const child of row.children)
      await visit(await api('pages/' + child.key), '문서', child.parent, [...ancestors, k]);
  }
  for (const [i, db] of roots.entries()) {
    const kind = ['프로젝트', '회의록', '목표', '문서', '문서', '일정', '문서'][i];
    if (kind === '문서') {
      await visit(await api('pages/' + db), kind, null);
      continue;
    }
    const src = await database(api, db, i === 5 ? roots[6] : null);
    const key = id(src.id);
    for (const p of await list(api, 'data_sources/' + key + '/query', {})) {
      if (id(p.parent.database_id) !== db) throw Error('Parent mismatch');
      await visit(
        p,
        kind,
        key,
        [],
        src.properties.상태?.status?.groups.find((g) => g.name === 'Complete')?.option_ids,
      );
    }
  }
  return out;
}
