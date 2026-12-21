import { readFileSync } from 'node:fs';
import { schema } from '../210/flow.mjs';
import { inputs, sourceIds } from '../211/search.mjs';
import original from '../../workflows/thread-search.json' with { type: 'json' };

export function install() {
  return (
    schema() +
    ['../48/answer.sql', '../50/thread.sql']
      .map((file) => readFileSync(new URL(file, import.meta.url), 'utf8'))
      .join('\n')
  );
}
export async function permissions(db) {
  const {
    rows: [row],
  } = await db.query(`select
 has_function_privilege('collector','lab16.start_scan()','execute') as collect,
 has_function_privilege('collector','lab50.answer(text,text,text,text)','execute') as answer_as_collector,
 has_function_privilege('workflow','lab50.answer(text,text,text,text)','execute') as answer,
 has_function_privilege('workflow','lab16.start_scan()','execute') as start_as_reader,
 has_function_privilege('workflow','lab16.receive(bigint,integer,jsonb)','execute') as save_as_reader,
 has_table_privilege('workflow','lab16.citable','select') as all_notes`);
  return row;
}
export async function bind(db) {
  for (const [i, r] of inputs('prior').entries()) {
    const res = await db.query(
      'insert into lab50.root(channel,thread,actor,source,revision,quote) select $1,$2,$3,id,revision,decision from lab16.citable where id=$4',
      [r.channel, r.thread, r.actor, sourceIds[i]],
    );
    if (res.rowCount !== 1) throw Error('missing root');
  }
}
export function reader() {
  const flow = structuredClone(original);
  const old = inputs('prior');
  const cases = [
    ...old,
    ...inputs('fresh'),
    inputs('late')[0],
    { ...old[1], actor: old[2].actor },
    { ...old[1], thread: old[2].thread },
  ];
  flow.nodes[1].parameters.jsCode = 'return ' + JSON.stringify(cases) + '.map(json=>({json}));';
  return flow;
}
