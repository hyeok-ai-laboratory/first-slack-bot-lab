import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import original from '../../workflows/free-retry.json' with { type: 'json' };
export const dispatch = readFileSync(new URL('./dispatch.sql', import.meta.url), 'utf8');
export function build(port, baseline = false) {
  assert(Number.isInteger(port) && port > 0 && port <= 65535);
  const flow = structuredClone(original);
  const claim = flow.nodes.find((n) => n.id === 'claim');
  const http = flow.nodes.find((n) => n.id === 'quota');
  assert.equal(http.parameters.url, '');
  assert.equal(http.retryOnFail, false);
  assert.equal(http.parameters.options.redirect.redirect.followRedirects, false);
  http.parameters.url = 'http://127.0.0.1:' + port + '/quota';
  if (baseline) return flow;
  const gate = structuredClone(claim);
  gate.id = 'dispatch';
  gate.name = '감시와 남은 무료 시간 재확인 후 한 번만 전달';
  gate.parameters.query = 'select ticket from lab34.dispatch($1::int)';
  gate.parameters.options = { queryReplacement: '={{ [ $json.ticket ] }}' };
  gate.position = [900, 0];
  http.position = [1200, 0];
  flow.nodes.find((n) => n.id === 'finish').position = [1500, 0];
  flow.nodes.push(gate);
  flow.connections[gate.name] = flow.connections[claim.name];
  flow.connections[claim.name] = { main: [[{ node: gate.name, type: 'main', index: 0 }]] };
  return flow;
}
