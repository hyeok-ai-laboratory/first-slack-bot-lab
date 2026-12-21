import assert from 'node:assert/strict';

// Compare the aggregate returned over SSH with the private DB snapshot.
// No scope value leaves the SQL query.
export function check(line, row, samples, outcome) {
  assert.equal(row.receiver, 'collecting');
  assert.equal(row.sampled_24h, false);
  assert.equal(row.timely, true);
  assert.equal(row.outcome, outcome);
  assert.equal(row.run_samples, String(samples));
  assert.equal(
    line,
    'window_pending revision=1 receiver=collecting collection=' +
      outcome +
      ' timely=true samples=' +
      samples +
      ' overlap_seconds=' +
      row.overlap_seconds,
  );
  if (samples <= 1) assert.equal(row.overlap_seconds, '0');
  else assert(Number(row.overlap_seconds) > 0 && Number(row.overlap_seconds) <= 90);
}
