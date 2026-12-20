// Fixed synthetic mapping. Never derive identifiers from the question or response.
export function request() {
  return {
    variables: { repo: 'RepoLab', issue: 7, pr: 9 },
    query: `query Progress($repo:ID!, $issue:Int!, $pr:Int!) {
      repo: node(id:$repo) {
        ... on Repository {
          id
          issue(number:$issue) {
            id number state repository { id }
            projectItems(first:20) {
              pageInfo { hasNextPage }
              nodes {
                isArchived project { id }
                status: fieldValueByName(name:"Status") {
                  ... on ProjectV2ItemFieldSingleSelectValue { optionId }
                }
              }
            }
          }
          pr: pullRequest(number:$pr) {
            id number state repository { id }
            closingIssuesReferences(first:20) {
              pageInfo { hasNextPage }
              nodes { id }
            }
          }
        }
      }
    }`,
  };
}

export function progress(page, github) {
  const unknown = { result: 'unknown' };
  const task = page?.properties?.State?.select?.name;
  if (
    page?.object !== 'page' ||
    page.id !== 'TaskLab' ||
    page.parent?.type !== 'data_source_id' ||
    page.parent.data_source_id !== 'SourceLab' ||
    page.archived !== false ||
    page.in_trash !== false ||
    !['대기', '진행', '완료'].includes(task)
  )
    return unknown;

  const repo = github?.data?.repo;
  const issue = repo?.issue;
  const pr = repo?.pr;
  if (
    github?.errors !== undefined ||
    repo?.id !== 'RepoLab' ||
    issue?.repository?.id !== repo.id ||
    issue.id !== 'IssueLab' ||
    issue.number !== 7 ||
    pr?.repository?.id !== repo.id ||
    pr.id !== 'PullLab' ||
    pr.number !== 9 ||
    !['OPEN', 'CLOSED'].includes(issue.state) ||
    !['OPEN', 'CLOSED', 'MERGED'].includes(pr.state)
  )
    return unknown;

  function complete(connection) {
    return (
      connection?.pageInfo?.hasNextPage === false &&
      Array.isArray(connection.nodes) &&
      connection.nodes.every((node) => node && typeof node === 'object')
    );
  }
  const refs = pr.closingIssuesReferences;
  const items = issue.projectItems;
  if (
    !complete(refs) ||
    !complete(items) ||
    refs.nodes.some((n) => !n.id) ||
    refs.nodes.filter((n) => n.id === issue.id).length !== 1 ||
    items.nodes.some((n) => !n.project?.id)
  )
    return unknown;

  const matches = items.nodes.filter((n) => n.project.id === 'BoardLab');
  if (matches.length !== 1 || matches[0].isArchived !== false) return unknown;
  const option = matches[0].status?.optionId;
  const project = new Map([
    ['opt1', '대기'],
    ['opt2', '진행'],
    ['opt3', '완료'],
  ]).get(option);
  if (!project) return unknown;
  return { result: 'linked', task, issue: issue.state, pr: pr.state, project };
}
