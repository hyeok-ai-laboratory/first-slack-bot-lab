import test from 'node:test';
import assert from 'node:assert/strict';
import { checkedStatus, linkFor, queryFor, describe } from '../team/progress.mjs';

const settings = {
  scope: 'mock',
  repo: 'Repo',
  issue: 'Issue',
  issueNumber: 7,
  pr: 'Pull',
  prNumber: 9,
  project: 'Board',
  item: 'Item',
  waiting: 'w',
  active: 'a',
  done: 'd',
};
const link = linkFor(JSON.stringify(settings), 'mock');
function response() {
  const repository = { id: 'Repo' };
  const issue = { id: 'Issue', number: 7, repository, state: 'CLOSED', stateReason: 'COMPLETED' };
  const pr = {
    id: 'Pull',
    number: 9,
    repository,
    state: 'MERGED',
    closingIssuesReferences: {
      totalCount: 1,
      pageInfo: { hasNextPage: false },
      nodes: [{ id: 'Issue' }],
    },
  };
  const item = {
    id: 'Item',
    project: { id: 'Board' },
    content: { id: 'Issue' },
    isArchived: false,
    status: { optionId: 'd' },
  };
  return { data: { repo: { id: 'Repo', issue, pr }, item } };
}

test('고정된 대상과 읽기 쿼리만 사용한다', () => {
  for (const patch of [
    { scope: 'other' },
    { issue: 'Pull' },
    { item: null },
    { prNumber: 7 },
    { issueNumber: '7' },
    { done: 'a' },
    { repo: ' ' },
  ]) {
    assert.equal(linkFor(JSON.stringify({ ...settings, ...patch }), 'mock'), undefined);
  }
  for (const v of ['', '{', null, undefined]) assert.equal(linkFor(v, 'mock'), undefined);
  const request = queryFor(link);
  assert.match(request.query, /^query Progress/);
  assert.doesNotMatch(request.query, /mutation|title|body/i);
  assert.deepEqual(request.variables, { repo: 'Repo', issueNumber: 7, prNumber: 9, item: 'Item' });
});
test('조회가 일부만 성공하거나 연결이 여러 개로 해석되면 상태를 반환하지 않는다', () => {
  for (const edit of [
    (r) => (r.errors = [{}]),
    (_, r) => (r.id = 'wrong'),
    (_, r) => (r.pr.repository.id = 'wrong'),
    (_, r) => (r.issue.number = 8),
    (_, r) => (r.pr.id = 'wrong'),
    (_, r) => delete r.issue.stateReason,
    (_, r) => (r.issue.stateReason = 'REOPENED'),
    (_, r) => (r.pr.state = 'unknown'),
    (_, r, i) => (i.isArchived = true),
    (_, r, i) => (i.content = null),
    (_, r, i) => (i.project.id = 'wrong'),
    (_, r, i) => (i.id = 'other'),
    (_, r, i) => (i.status.optionId = 'unknown'),
    (_, r, i, c) => (c.nodes[0].id = 'other'),
    (_, r, i, c) => (c.nodes = [null]),
    (_, r, i, c) => (c.totalCount = 2),
    (_, r, i, c) => (c.pageInfo.hasNextPage = true),
    (_, r, i, c) => {
      c.nodes.push({ id: 'Issue' });
      c.totalCount = 2;
    },
  ]) {
    const x = response();
    edit(x, x.data.repo, x.data.item, x.data.repo.pr.closingIssuesReferences);
    assert.equal(checkedStatus(link, x), undefined, String(edit));
  }
});
test('완료는 닫은 사유와 네 상태가 일치할 때만 표시한다', () => {
  const x = response();
  x.data.repo.issue.title = 'untrusted';
  const show = (task = '완료') => describe(task, checkedStatus(link, x));
  assert.match(show(), /모두 완료 조건 충족/);
  assert.doesNotMatch(show(), /untrusted/);
  assert.match(show('진행'), /완료 미확인/);
  x.data.item.status.optionId = 'a';
  assert.match(show(), /완료 미확인/);
  x.data.item.status.optionId = 'd';
  for (const reason of [null, 'NOT_PLANNED', 'DUPLICATE']) {
    x.data.repo.issue.stateReason = reason;
    assert.match(show(), /완료 미확인/);
  }
  x.data.repo.issue.stateReason = 'COMPLETED';
  x.data.repo.pr.state = 'CLOSED';
  assert.match(show(), /완료 미확인/);
});
