import { readFileSync } from 'node:fs';
import { schema, batch } from '../203/batch.mjs';

export const install = () =>
  schema() + readFileSync(new URL('./scan.sql', import.meta.url), 'utf8');
export const empty = new URL('../203/empty.sql', import.meta.url);

export function pages(withdrawn = false) {
  return [1, 2].flatMap((pass) =>
    Array.from({ length: 6 }, (_, page) => {
      const results = Array.from({ length: 20 }, (_, i) => {
        const n = 20 * page + i + 1,
          changed = withdrawn && n === 1;
        return {
          id: 'D' + String(n).padStart(3, '0'),
          revision: changed ? 2 : 1,
          confirmed: !changed,
          decision: (n % 2 ? 'A' : 'B') + ' → 진행',
        };
      });
      return {
        pass,
        position: page ? 'p' + page : '',
        body: { results, has_more: page < 5, next_cursor: page === 5 ? null : 'p' + (page + 1) },
      };
    }),
  );
}
export async function seed(db, rows) {
  await db.query('truncate lab16.responses');
  await db.query(
    'insert into lab16.responses select * from jsonb_to_recordset($1) as r(pass integer,position text,body jsonb)',
    [JSON.stringify(rows)],
  );
}
export async function start(db) {
  return (await db.query('select lab16.start_scan() as ticket')).rows[0].ticket;
}
export async function advance(db, ticket, ordinal) {
  return (await db.query('select lab16.advance($1,$2) as outcome', [ticket, ordinal])).rows[0]
    .outcome;
}
export async function counts(db) {
  const {
    rows: [r],
  } = await db.query(
    'select (select count(*)::int from lab16.history) as total,count(*)::int as citations from lab16.citable',
  );
  return [r.total, r.citations];
}
export function flow() {
  const original = batch();
  const [trigger, begin, part] = ['trigger', 'begin', 'part0'].map((id) =>
    original.nodes.find((n) => n.id === id),
  );
  begin.parameters.query = 'select lab16.start_scan()::text as ticket';
  const nodes = [trigger, begin];
  const connections = { [trigger.name]: original.connections[trigger.name] };
  for (let i = 1; i <= 12; i++) {
    const next = structuredClone(part);
    next.id = 'read' + i;
    next.name = '커서 순회 ' + i;
    next.position = [(i + 1) * 270, 0];
    next.parameters.query =
      'select $1::text as ticket,lab16.advance($1::bigint,' + i + ') as outcome';
    next.parameters.options.queryReplacement = '={{ [$json.ticket] }}';
    connections[nodes.at(-1).name] = { main: [[{ node: next.name, type: 'main', index: 0 }]] };
    nodes.push(next);
  }
  return { ...original, nodes, connections };
}
