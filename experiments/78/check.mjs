import assert from 'node:assert/strict';

export function checkWindow(rows) {
  assert.equal(rows.length, 3);
  const [first] = rows;
  assert(first.generation);
  for (const [i, row] of rows.entries()) {
    assert.equal(row.scheduled, true);
    assert.equal(row.connected, true);
    assert.equal(row.generation, first.generation);
    assert.equal(row.posts, 0);
    assert.equal(row.writes, i === 1 ? 1 : 0);
    if (i) {
      const prior = rows[i - 1];
      const gap = row.observed - prior.observed;
      assert(gap >= 45000 && gap <= 90000, 'unexpected schedule gap');
      assert.equal(Math.floor(row.observed / 60000) - Math.floor(prior.observed / 60000), 1);
    }
  }
}
