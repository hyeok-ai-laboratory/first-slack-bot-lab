// One operator-selected test link. Never interpolate a mention into GraphQL.
export function linkFor(value, scope) {
  let link;
  try {
    link = JSON.parse(value);
  } catch {
    return;
  }
  if (!scope || link?.scope !== scope) return;
  const { repo, issue, pr, project, item, waiting, active, done, issueNumber, prNumber } = link;
  const ids = [repo, issue, pr, project, item, waiting, active, done];
  if (
    ids.some((x) => typeof x !== 'string' || !/^[A-Za-z0-9_+=/-]{1,200}$/.test(x)) ||
    new Set(ids).size !== ids.length ||
    issueNumber === prNumber ||
    ![issueNumber, prNumber].every((n) => Number.isInteger(n) && n > 0 && n <= 2147483647)
  )
    return;
  return { repo, issue, pr, project, item, waiting, active, done, issueNumber, prNumber };
}

export function queryFor({ repo, issueNumber, prNumber, item }) {
  return {
    variables: { repo, issueNumber, prNumber, item },
    query: `query Progress($repo:ID!,$issueNumber:Int!,$prNumber:Int!,$item:ID!) {
    repo: node(id:$repo) {
      ... on Repository {
        id
        issue(number:$issueNumber) { id number state stateReason repository { id } }
        pr: pullRequest(number:$prNumber) {
          id number state repository { id }
          closingIssuesReferences(first:20) { totalCount pageInfo { hasNextPage } nodes { id } }
        }
      }
    }
    item: node(id:$item) {
      ... on ProjectV2Item {
        id isArchived project { id }
        content { ... on Issue { id } }
        status: fieldValueByName(name:"Status") {
          ... on ProjectV2ItemFieldSingleSelectValue { optionId }
        }
      }
    }
  }`,
  };
}

export function checkedStatus(link, response) {
  const { repo, item } = response?.data ?? {};
  const issue = repo?.issue,
    pr = repo?.pr;
  if (
    response?.errors !== undefined ||
    repo?.id !== link.repo ||
    issue?.id !== link.issue ||
    issue.number !== link.issueNumber ||
    issue.repository?.id !== link.repo ||
    pr?.id !== link.pr ||
    pr.number !== link.prNumber ||
    pr.repository?.id !== link.repo ||
    item?.id !== link.item ||
    item.project?.id !== link.project ||
    item.isArchived !== false ||
    item.content?.id !== link.issue ||
    !['OPEN', 'CLOSED', 'MERGED'].includes(pr.state)
  )
    return;
  const refs = pr.closingIssuesReferences;
  if (
    refs?.pageInfo?.hasNextPage !== false ||
    !Array.isArray(refs.nodes) ||
    refs.nodes.length > 20 ||
    refs.totalCount !== refs.nodes.length ||
    refs.nodes.some((r) => typeof r?.id !== 'string' || !r.id) ||
    new Set(refs.nodes.map((r) => r.id)).size !== refs.totalCount ||
    !refs.nodes.some((r) => r.id === link.issue)
  )
    return;
  const project = new Map([
    [link.waiting, '대기'],
    [link.active, '진행'],
    [link.done, '완료'],
  ]).get(item.status?.optionId);
  if (!project) return;
  const reason = issue.stateReason;
  if (issue.state === 'OPEN') {
    if (reason !== null && reason !== 'REOPENED') return;
  } else if (
    issue.state !== 'CLOSED' ||
    !['COMPLETED', 'NOT_PLANNED', 'DUPLICATE', null].includes(reason)
  )
    return;
  return { link, issue: issue.state, reason, pr: pr.state, project };
}

export function describe(task, status) {
  const { issue, reason, pr, project, link } = status;
  const closed = issue === 'CLOSED' && reason === 'COMPLETED';
  const done = closed && pr === 'MERGED' && task === '완료' && project === '완료';
  const reasonText = issue === 'CLOSED' ? ' (' + (reason ?? '사유 미확인') + ')' : '';
  return [
    'Notion 업무 ' + task + ' · Projects ' + project,
    'Issue #' + link.issueNumber + ' ' + issue + reasonText + ' · PR #' + link.prNumber + ' ' + pr,
    done ? '네 상태 모두 완료 조건 충족' : '완료 미확인 · 각 상태를 따로 확인하세요.',
  ].join('\n');
}
