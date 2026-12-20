import assert from 'node:assert/strict';
import test from 'node:test';
import { request, progress } from '../experiments/24/progress.mjs';
import { samples } from '../experiments/24/sample.mjs';
import flow from '../workflows/linked-progress.json' with { type: 'json' };

test('읽기 요청과 내보낸 노드의 가상 응답이 일치하며 상태를 독립적으로 보존한다', () => {
  const [, source, read] = flow.nodes;
  assert.equal(flow.active, false);
  assert.ok(source.parameters.jsCode.startsWith(request.toString() + '\n' + samples.toString()));
  assert.ok(read.parameters.jsCode.startsWith(progress.toString()));
  assert.match(request().query, /^query Progress/);
  assert.doesNotMatch(request().query, /mutation/i);
  const rows = new Function(source.parameters.jsCode)();
  assert.equal(rows.length, 8);
  for (const { json } of rows) assert.deepEqual(json.request, request());
  const run = new Function('$input', read.parameters.jsCode);
  const output = run({ all: () => rows.reverse() });
  assert.deepEqual(output.pop(), {
    json: { result: 'linked', task: '진행', issue: 'OPEN', pr: 'MERGED', project: '대기' },
  });
  assert.deepEqual(output, Array(7).fill({ json: { result: 'unknown' } }));
});

test('대상 변경, 불완전한 페이지, 중복, 보관, 누락은 상태를 숨긴다', () => {
  for (const edit of [
    (p) => (p.id = 'Other'),
    (p) => (p.archived = true),
    (p) => (p.properties.State.select = null),
    (_, i) => (i.id = 'other'),
    (_, i) => (i.repository.id = 'other'),
    (_, i) => (i.number = 8),
    (_, i) => (i.state = 'MERGED'),
    (_, i) => i.projectItems.nodes.push(null),
    (_, i) => (i.projectItems.nodes[0].isArchived = true),
    (_, i) => (i.projectItems.nodes[0].status.optionId = 'other'),
    (_, i) => i.projectItems.nodes.push(i.projectItems.nodes[0]),
    (_, i) => (i.projectItems.nodes[0].status = null),
    (_, i, r) => (r.id = 'other'),
    (_, i, r) => (r.repository.id = 'other'),
    (_, i, r) => (r.number = 7),
    (_, i, r) => r.closingIssuesReferences.nodes.push({ id: i.id }),
    (_, i, r) => (r.closingIssuesReferences.pageInfo.hasNextPage = true),
    (_, i, r) => (r.closingIssuesReferences.pageInfo = null),
  ]) {
    const [{ page, github }] = samples();
    const { issue, pr } = github.data.repo;
    edit(page, issue, pr);
    assert.deepEqual(progress(page, github), { result: 'unknown' }, String(edit));
  }
  assert.deepEqual(progress(null, null), { result: 'unknown' });
});

test('다른 보드와 이슈가 앞에 있어도 지정한 연결만 읽고 임의 텍스트를 반환하지 않는다', () => {
  const [{ page, github }] = samples();
  const { issue, pr } = github.data.repo;
  issue.projectItems.nodes.unshift({ project: { id: 'other' }, status: { optionId: 'opt3' } });
  pr.closingIssuesReferences.nodes.unshift({ id: 'other' });
  pr.state = 'CLOSED';
  issue.title = 'untrusted';
  page.properties.State.select.name = '완료';
  assert.deepEqual(progress(page, github), {
    result: 'linked',
    task: '완료',
    issue: 'OPEN',
    pr: 'CLOSED',
    project: '대기',
  });
});
