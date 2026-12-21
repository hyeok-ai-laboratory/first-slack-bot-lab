import assert from 'node:assert/strict';

// Instrument the disposable fixture only. Return the first valid result before
// changing the GitHub or Notion response for the next request.
export function instrument(source) {
  function replace(anchor, replacement) {
    assert.equal(source.split(anchor).length, 2, 'unexpected fixture: ' + anchor);
    source = source.replace(anchor, replacement);
  }
  replace('let fault;', 'let fault; let githubReads=0;');
  replace(
    "if (url === '/graphql') {",
    `if (url === '/graphql') {
    githubReads++;
    if(req.method!=='POST' || !/^query Progress/.test(body.query) || /mutation/i.test(body.query))
      throw new Error('expected read only');`,
  );
  replace(
    'return send(result);',
    `if(fault==='wrongRepo')result.data.repo.id='Other';
  if(fault==='wrongIssue')result.data.item.content.id='Other';
  if(fault==='incomplete')result.data.repo.pr.closingIssuesReferences.pageInfo.hasNextPage=true;
  if(fault?.startsWith('after:'))fault=fault.slice(6);
  return send(result);`,
  );
  replace('      writes,', '      githubReads, writes,');
  return source;
}
