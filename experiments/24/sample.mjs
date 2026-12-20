export function samples() {
  const page = {
    object: 'page',
    id: 'TaskLab',
    parent: { type: 'data_source_id', data_source_id: 'SourceLab' },
    archived: false,
    in_trash: false,
    properties: { State: { select: { name: '진행' } } },
  };
  const repo = {
    id: 'RepoLab',
    issue: {
      id: 'IssueLab',
      number: 7,
      state: 'OPEN',
      repository: { id: 'RepoLab' },
      projectItems: {
        pageInfo: { hasNextPage: false },
        nodes: [{ isArchived: false, project: { id: 'BoardLab' }, status: { optionId: 'opt1' } }],
      },
    },
    pr: {
      id: 'PullLab',
      number: 9,
      state: 'MERGED',
      repository: { id: 'RepoLab' },
      closingIssuesReferences: { pageInfo: { hasNextPage: false }, nodes: [{ id: 'IssueLab' }] },
    },
  };
  const rows = Array.from({ length: 8 }, () =>
    JSON.parse(JSON.stringify({ page, github: { data: { repo } } })),
  );
  rows[1].github.data.repo.id = 'OtherRepo';
  rows[2].github.data.repo.pr.closingIssuesReferences.nodes[0].id = 'OtherIssue';
  rows[3].github.data.repo.issue.projectItems.nodes[0].project.id = 'OtherBoard';
  rows[4].github.data.repo.issue.projectItems.pageInfo.hasNextPage = true;
  rows[5].github.errors = [{ message: 'partial' }];
  rows[6].page.in_trash = true;
  rows[7].page.parent.data_source_id = 'OtherSource';
  return rows;
}
