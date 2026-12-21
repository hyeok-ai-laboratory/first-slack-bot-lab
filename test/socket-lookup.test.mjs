import assert from 'node:assert/strict';
import test from 'node:test';
import { connect } from '../experiments/156/wire.mjs';
import { lookup } from '../experiments/156/search.mjs';

const flow = {
  id: 'TeamApprovalFlow',
  nodes: ['review', 'reply', 'observe'].map((id) => ({
    name: id,
    id,
    type: 'CUSTOM.team',
    parameters: { step: id },
  })),
  connections: { review: { main: [[{ node: 'reply', index: 0, type: 'main' }]] } },
};

test('검토에서 회신까지의 유일한 연결에만 검색 노드를 삽입한다', () => {
  const changed = connect(flow);
  const node = changed.nodes.at(-1);
  assert.equal(node.type, 'CUSTOM.lookup');
  assert.equal(changed.connections.review.main[0][0].node, node.name);
  assert.deepEqual(changed.connections[node.name], flow.connections.review);
  assert.throws(() => connect(changed));
  for (const edit of [
    (f) => f.nodes.splice(1, 1),
    (f) => f.nodes.push(f.nodes[0]),
    (f) => f.connections.review.main[0].push({ node: 'reply' }),
    (f) => (f.connections.observe = f.connections.review),
    (f) => (f.nodes[0].parameters.step = 'reply'),
  ]) {
    const copy = structuredClone(flow);
    edit(copy);
    assert.throws(() => connect(copy));
  }
});

test('가상 환경과 채널 전용 및 루프백 조건이 없으면 검색 전에 차단한다', async () => {
  const env = { LAB_CHANNEL_ONLY: '1', LAB_MOCK: '1' };
  for (const [host, settings] of [
    ['127.0.0.1', {}],
    ['127.0.0.1', { ...env, LAB_CHANNEL_ONLY: '0' }],
    ['127.0.0.1', { ...env, LAB_MOCK: '0' }],
    ['db', env],
  ]) {
    await assert.rejects(
      lookup({ options: { host } }, 'EvExample', settings),
      /Local channel fixture required/,
    );
  }
});
