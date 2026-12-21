import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { cluster } from '../8/cluster.mjs';
import { local } from '../64/local.mjs';
import { until } from '../74/events.mjs';
import { instrument } from './faults.mjs';

await cluster(
  async (lab) => {
    const { pool, home } = lab;
    const { worker, fixture, control } = await local(lab, 'tasks');
    const path = home + '/team/fixture.mjs';
    writeFileSync(path, instrument(readFileSync(path, 'utf8')));
    const stopFixture = fixture();
    let stop;
    try {
      stop = worker();
      await until(
        'socket',
        async () =>
          (await pool.query('select 1 from socket_health where connected')).rowCount === 1,
        95000,
      );
      let seq = 0,
        replies = 0,
        blocked = 0;
      const conflict =
        /Notion 업무 대기 · Projects 진행\nIssue #7 OPEN · PR #9 MERGED\n완료 미확인/;
      async function check(fault, expected, reads) {
        const ts = String(1700000100 + ++seq) + '.000001';
        const event = { i: seq % 6, id: 'Link' + seq, cmd: '개발 진행 상황', ts };
        const before = await control({ fault });
        await control({ events: [event, event] });
        const lookup = async () =>
          (await pool.query('select reply,sent,suppressed_at from inbox where event_ts=$1', [ts]))
            .rows;
        await until('final ' + seq, async () => {
          const [row] = await lookup();
          return row?.sent || row?.suppressed_at;
        });
        await until('ack ' + seq, async () => (await control()).acks === 2 * seq);
        const rows = await lookup();
        assert.equal(rows.length, 1);
        const [row] = rows;
        const result = await control({ from: replies });
        assert.equal(result.githubReads - before.githubReads, reads, fault);
        if (expected) {
          assert(row.sent && !row.suppressed_at);
          assert.equal(result.posts.length, 1);
          const [post] = result.posts;
          assert.equal(post.thread_ts, ts);
          assert.equal(post.channel, 'CLABONLY');
          assert.match(post.text, expected);
          if (expected !== conflict) assert.doesNotMatch(post.text, /OPEN|MERGED|Projects|Issue #/);
          replies++;
        } else {
          assert(!row.sent && row.suppressed_at);
          assert.match(row.reply, conflict);
          assert.equal(result.posts.length, 0);
          blocked++;
        }
        assert.deepEqual([result.count, result.writes, result.taskWrites], [replies, 0, 0]);
      }
      await check(null, conflict, 2);
      for (const fault of [
        'denied',
        'partial',
        'foreign',
        'wrongRepo',
        'wrongIssue',
        'incomplete',
        'source',
      ]) {
        await check(fault, /^개발 진행 상황 미확인/, fault === 'source' ? 0 : 1);
      }
      for (const fault of ['denied', 'partial', 'foreign', 'changed', 'source']) {
        await check('after:' + fault, null, fault === 'source' ? 1 : 2);
      }
      await check(null, conflict, 2);
      const r = await control();
      assert.deepEqual([seq, blocked, r.count, r.acks, r.githubReads], [14, 5, 9, 28, 19]);
      console.log(
        'commands',
        seq,
        'acks',
        r.acks,
        'reads',
        r.githubReads,
        'replies',
        replies,
        'stale blocked',
        blocked,
        'writes',
        r.writes + r.taskWrites,
      );
    } finally {
      try {
        if (stop) await stop();
      } finally {
        await stopFixture();
      }
    }
  },
  new URL('../../team/schema.sql', import.meta.url),
);
