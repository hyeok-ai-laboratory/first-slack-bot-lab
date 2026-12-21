import assert from 'node:assert/strict';
import { calendarAction, calendarCommand, calendarCurrent } from './team-write.mjs';
import { teamCommand, assigned, select } from './team-read.mjs';
import { pool, mock } from './api.mjs';
assert(mock);
const uid = (n) => String(n).padStart(32, '0');
const roots = Array.from({ length: 7 }, (_, i) => uid(i));
const source = uid(8);
const common = { archived: false, in_trash: false };
let hidden = false,
  row,
  writes = 0;
const people = { U1: { notion: uid(9), groups: ['개발'] } };
const s = {
  roots,
  people,
  key: 'test',
  api: async (path, data, method, write) => {
    assert(write);
    if (path === 'databases/' + roots[5])
      return {
        ...common,
        object: 'database',
        id: roots[5],
        parent: { type: 'block_id', block_id: roots[6] },
        data_sources: [{ id: source }],
      };
    if (path === 'data_sources/' + source)
      return {
        ...common,
        id: source,
        parent: { type: 'database_id', database_id: roots[5] },
        properties: { 이름: { type: 'title' }, 날짜: { type: 'date' }, 사람: { type: 'people' } },
      };
    if (path === 'data_sources/' + source + '/query')
      return { results: row && !hidden ? [row] : [], has_more: false };
    assert.equal(path, row ? 'pages/' + uid(7) : 'pages');
    assert.equal(method, row ? 'PATCH' : 'POST');
    writes++;
    row = {
      ...common,
      object: 'page',
      id: uid(7),
      last_edited_time: 'v' + writes,
      parent: { type: 'data_source_id', data_source_id: source, database_id: roots[5] },
      properties: {
        이름: { type: 'title', title: [{ plain_text: '점검' }] },
        날짜: { type: 'date', ...data.properties.날짜 },
        사람: { type: 'people', people: [{ id: uid(9) }] },
      },
    };
    throw Error('lost response');
  },
};
assert.deepEqual(assigned('그룹 개발', 'U2', people), [uid(9)]);
assert.equal(assigned('내', 'U2', people), null);
assert.equal(select([{ kind: '목표', done: true }], teamCommand('투두'), [], Date.now()).length, 0);
const scope = 'test' + Date.now();
const act = (e) => calendarAction(pool, e, async () => true, s);
async function ask(thread, cmd) {
  const e = {
    thread,
    scope,
    actor: 'U1',
    intent: 'calendar',
    command: calendarCommand(cmd, Date.now()),
    id: scope + thread,
  };
  await pool.query(
    "insert into inbox(id,scope,actor,thread,intent,response_ts,sent)values($1,$2,$3,$4,'calendar','2',now())",
    [e.id, scope, e.actor, thread],
  );
  const proposal = await act(e);
  assert(await calendarCurrent(proposal.snapshot, s));
  return { ...e, intent: 'approve', event_ts: '3' };
}
const a = await ask('a', '내 캘린더 내일 10:00 점검 등록해줘');
await act({ ...a, actor: 'U2' });
await act({ ...a, event_ts: '1' });
assert.equal(writes, 0);
const results = await Promise.all(Array.from({ length: 6 }, () => act(a)));
assert.equal(results.filter((r) => r.text?.includes('재조회')).length, 1);
assert.equal(writes, 1);
const b = await ask('b', '노션 일정 내일 11:00 점검 수정해줘');
row.last_edited_time = 'changed';
assert.match(await act(b), /미반영/);
assert.equal(writes, 1);
const c = await ask('c', '노션 일정 내일 11:00 점검 변경해줘');
assert.match((await act(c)).text, /재조회/);
assert.equal(writes, 2);
assert.equal(
  select(
    [
      { kind: '일정', start: '2026-12-21' },
      { kind: '일정', start: '2026-12-28' },
    ],
    teamCommand('이번 주 캘린더'),
    [],
    Date.parse('2026-12-23T00:00Z'),
  ).length,
  1,
);
row = undefined;
const d = await ask('d', '내 캘린더 내일 12:00 점검 등록해줘');
hidden = true;
assert.match(await act(d), /미확인/);
const f = await ask('f', '내 캘린더 내일 12:00 점검 등록해줘');
assert.match(await act(f), /미확인/);
assert.equal(writes, 3);
hidden = false;
assert.match((await act({ ...d, intent: 'result' })).text, /재조회/);
await pool.end();
console.log(
  'Team calendar passed: six duplicate approvals, stale proposal, identity, group, lost POST and PATCH',
);
