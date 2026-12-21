import { readFileSync } from 'node:fs';
import { install, flow } from '../206/cursor.mjs';
import { http, decoder } from '../207/transport.mjs';

export function schema() {
  return install() + readFileSync(new URL('./receive.sql', import.meta.url), 'utf8');
}
export function build(port) {
  const original = flow();
  const [trigger, begin, pg] = original.nodes;
  begin.parameters.query = "select lab16.start_scan()::text as ticket,''::text as cursor";
  const nodes = [trigger, begin],
    connections = { [trigger.name]: original.connections[trigger.name] };
  function append(node, id) {
    node.name = node.id = id;
    node.position = [nodes.length * 280, 0];
    connections[nodes.at(-1).name] = { main: [[{ node: id, type: 'main', index: 0 }]] };
    nodes.push(node);
  }
  function code(jsCode, id) {
    append(
      {
        type: 'n8n-nodes-base.code',
        typeVersion: 2,
        parameters: { mode: 'runOnceForAllItems', jsCode },
      },
      id,
    );
  }
  for (let i = 1; i <= 12; i++) {
    const prior = JSON.stringify(nodes.at(-1).name);
    append(http(port), 'http' + i);
    code(
      decoder() +
        '\nconst prev=$(' +
        prior +
        ').first().json;\nreturn [{json:{ticket:prev.ticket,envelope:{cursor:prev.cursor,response:read($input.first().json)}}}];',
      'decode' + i,
    );
    const receive = structuredClone(pg);
    receive.parameters.query = 'select * from lab16.receive($1::bigint,' + i + ',$2::jsonb)';
    receive.parameters.options.queryReplacement =
      '={{ [$json.ticket, JSON.stringify($json.envelope)] }}';
    append(receive, 'save' + i);
    if (i < 12)
      code(
        "return $input.all().filter(i=>i.json.outcome==='next' && typeof i.json.cursor==='string');",
        'continue' + i,
      );
  }
  return { ...original, name: '격리 목록 조회와 관측', nodes, connections };
}
