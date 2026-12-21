import { pinned } from '../27/boundary.mjs';
import retry from '../../workflows/free-retry.json' with { type: 'json' };

// Fixed synthetic IDs are assigned by the test owner, never by the response.
export function external(n) {
  return '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
}
export function endpoint(port) {
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw Error('local port required');
  return 'http://127.0.0.1:' + port + '/v1/data_sources/' + pinned().source + '/query';
}
export function read(response) {
  const closed = (results = []) => ({ results, has_more: null, next_cursor: null });
  if (response?.statusCode !== 200 || typeof response.data !== 'string') return closed();
  let body;
  try {
    body = JSON.parse(response.data);
  } catch {
    return closed();
  }
  if (body?.object !== 'list' || !Array.isArray(body.results)) return closed();
  const ids = new Map(
    Array.from({ length: 120 }, (_, i) => [external(i + 1), 'D' + String(i + 1).padStart(3, '0')]),
  );
  const cfg = pinned(),
    results = [],
    seen = new Set();
  let ok = body.results.length === 20;
  for (const page of body.results) {
    const id = ids.get(page?.id);
    if (
      !id ||
      page.object !== 'page' ||
      page.archived !== false ||
      page.in_trash !== false ||
      page.parent?.type !== 'data_source_id' ||
      page.parent.database_id !== cfg.database ||
      page.parent.data_source_id !== cfg.source
    ) {
      ok = false;
      continue;
    }
    const { revision, confirmed, decision } = page;
    if (!Number.isSafeInteger(revision) || revision < 1 || revision > 999999999) {
      ok = false;
      continue;
    }
    const task = Number(id.slice(1)) % 2 ? 'A' : 'B';
    const valid =
      typeof confirmed === 'boolean' && [task + ' → 진행', task + ' → 완료'].includes(decision);
    if (!valid || seen.has(id)) ok = false;
    seen.add(id);
    // Let the observation store quarantine a trusted newer version with missing content.
    results.push({
      id,
      revision,
      confirmed: valid ? confirmed : null,
      decision: valid ? decision : null,
    });
  }
  const more = body.has_more,
    next = body.next_cursor;
  if (
    !ok ||
    typeof more !== 'boolean' ||
    (more ? typeof next !== 'string' || !next.trim() || next.length > 128 : next !== null)
  )
    return closed(results);
  return { results, has_more: more, next_cursor: next };
}

export function http(port) {
  const node = structuredClone(retry.nodes.find((n) => n.id === 'quota'));
  node.id = 'request';
  node.name = '격리 목록 한 페이지 조회';
  Object.assign(node.parameters, {
    method: 'POST',
    url: endpoint(port),
    sendBody: true,
    specifyBody: 'json',
    jsonBody:
      '={{ JSON.stringify($json.cursor ? {page_size:20,start_cursor:$json.cursor} : {page_size:20}) }}',
  });
  node.parameters.options.response.response.responseFormat = 'text';
  node.onError = 'continueRegularOutput';
  return node;
}
export const decoder = () => [pinned, external, read].map((f) => f.toString()).join('\n');
