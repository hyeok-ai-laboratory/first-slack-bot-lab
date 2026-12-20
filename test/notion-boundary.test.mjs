import test from 'node:test';
import assert from 'node:assert/strict';
import { pinned, inScope, samples } from '../experiments/27/boundary.mjs';
import flow from '../workflows/notion-boundary.json' with { type: 'json' };

test('내보낸 n8n 노드가 고정한 대상만 확인하고 페이지 데이터를 반환하지 않는다', () => {
  const [, sample, filter] = flow.nodes;
  assert.equal(flow.active, false);
  assert.ok(sample.parameters.jsCode.startsWith(pinned.toString() + '\n' + samples.toString()));
  assert.ok(filter.parameters.jsCode.startsWith(pinned.toString() + '\n' + inScope.toString()));
  const rows = new Function(sample.parameters.jsCode)();
  const run = new Function('$input', filter.parameters.jsCode);
  rows[1].json.config = { ...pinned(), source: rows[1].json.task.parent.data_source_id };
  assert.deepEqual(
    run({ all: () => rows }),
    rows.map((_, i) => ({ json: { inScope: i === 0 || i === 8 } })),
  );
});
test('빈 값과 중복, 뒤바뀐 대상과 잘못된 하이픈 위치는 거부한다', () => {
  const cfg = pinned();
  const [{ note, task }] = samples(cfg);
  assert.equal(inScope(task, note, cfg), false);
  assert.equal(inScope(note, note, { ...cfg, task: cfg.note }), false);
  for (const field of Object.keys(cfg)) {
    for (const value of [
      null,
      undefined,
      '',
      17,
      {},
      cfg[field] + '-',
      cfg[field].replace('-', '--'),
    ]) {
      assert.equal(inScope(note, task, { ...cfg, [field]: value }), false);
    }
  }
});
test('제안 후 이동한 페이지는 같은 ID라도 재검사에서 차단한다', () => {
  const cfg = pinned();
  for (const key of ['note', 'task']) {
    for (const field of ['database_id', 'data_source_id']) {
      const [row] = samples(cfg);
      assert.ok(inScope(row.note, row.task, cfg));
      row[key].parent[field] = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
      assert.equal(inScope(row.note, row.task, cfg), false);
      delete row[key].parent[field];
      assert.equal(inScope(row.note, row.task, cfg), false);
    }
  }
});
