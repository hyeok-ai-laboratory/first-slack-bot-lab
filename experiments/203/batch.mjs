import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import original from '../../workflows/note-history.json' with { type: 'json' };

// Expand only the disposable fixture. Keep the task allowlist and publication logic.
export function schema(sql = readFileSync(new URL('../16/history.sql', import.meta.url), 'utf8')) {
  const marker = "in ('A','B')";
  const ids = Array.from(
    { length: 120 },
    (_, i) => "'D" + String(i + 1).padStart(3, '0') + "'",
  ).join(',');
  assert.equal(sql.split(marker).length, 6);
  const fixed = "insert into lab16.target values ('A','A'),('B','B');";
  assert.equal(sql.split(fixed).length, 2);
  assert.equal(sql.split('jsonb_array_length(pages) <> 2 then').length, 2);
  return sql
    .replaceAll(marker, (m, offset) =>
      sql.slice(0, offset).endsWith('task ') ? m : 'in (' + ids + ')',
    )
    .replace(
      fixed,
      `insert into lab16.target select 'D'||lpad(i::text,3,'0'),case when i%2=1 then 'A' else 'B' end from generate_series(1,120) i;`,
    )
    .replace('jsonb_array_length(pages) <> 2 then', 'jsonb_array_length(pages) <> 120 then');
}

// Carry the same ticket and accumulated pages through six separate DB reads.
export function batch() {
  const flow = structuredClone(original);
  const node = (id) => flow.nodes.find((n) => n.id === id);
  const read = node('read'),
    begin = node('begin'),
    save = node('save');
  const link = (from, to) => {
    flow.connections[from.name] = { main: [[{ node: to.name, type: 'main', index: 0 }]] };
  };
  delete flow.connections[read.name];
  flow.nodes = flow.nodes.filter((n) => !['read', 'note'].includes(n.id));
  let previous = begin;
  for (let i = 0; i < 6; i++) {
    const part = structuredClone(read);
    part.id = 'part' + i;
    part.name = '가상 회의록 묶음 ' + (i + 1);
    part.position = [540 + i * 270, 0];
    part.parameters.query = `select $1::text as ticket, $2::jsonb || coalesce(jsonb_agg(s order by id),'[]'::jsonb) as pages from lab16.source s where id between 'D${String(i * 20 + 1).padStart(3, '0')}' and 'D${String(i * 20 + 20).padStart(3, '0')}'`;
    part.parameters.options.queryReplacement =
      i === 0
        ? "={{ [$json.ticket, '[]'] }}"
        : '={{ [$json.ticket, JSON.stringify($json.pages)] }}';
    flow.nodes.push(part);
    link(previous, part);
    previous = part;
  }
  save.position = [2160, 0];
  link(previous, save);
  return flow;
}
