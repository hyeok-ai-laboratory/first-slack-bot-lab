import assert from 'node:assert/strict';

export function connect(flow) {
  const copy = structuredClone(flow);
  const { nodes, connections } = copy;
  const step = (id) => {
    const matches = nodes.filter((n) => n.id === id);
    assert.equal(matches.length, 1);
    const [n] = matches;
    assert.equal(n.type, 'CUSTOM.team');
    assert.equal(n.parameters.step, id);
    return n.name;
  };
  const review = step('review'),
    reply = step('reply');
  const name = '가상 질문 검색과 근거 재검사';
  const edge = (node) => ({ main: [[{ node, type: 'main', index: 0 }]] });
  assert.equal(copy.id, 'TeamApprovalFlow');
  assert.equal(new Set(nodes.map((n) => n.name)).size, nodes.length);
  assert(!nodes.some((n) => n.id === 'lookup' || n.name === name));
  assert(!Object.hasOwn(connections, name));
  assert.deepEqual(connections[review], edge(reply));
  for (const [from, links] of Object.entries(connections)) {
    if (from !== review)
      for (const port of Object.values(links)) assert(!port.flat().some((e) => e.node === reply));
  }
  nodes.push({
    id: 'lookup',
    name,
    type: 'CUSTOM.lookup',
    typeVersion: 1,
    position: [560, 0],
    parameters: {},
  });
  connections[review] = edge(name);
  connections[name] = edge(reply);
  return copy;
}
