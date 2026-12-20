import { readFileSync } from 'node:fs';
import { setTimeout as wait } from 'node:timers/promises';
import assert from 'node:assert/strict';
import { local } from './local.mjs';
import { observe, tick } from '../60/setup.mjs';
import flow from '../../workflows/service-observation.json' with { type: 'json' };

async function until(label, fn, limit = 60000) {
  const deadline = Date.now() + limit;
  while (Date.now() < deadline) {
    const ok = await fn();
    if (ok) return ok;
    await wait(150);
  }
  throw Error('timeout: ' + label);
}

const phase = process.argv[2] ?? 'after';
assert(['before', 'after'].includes(phase), 'expected before or after');
const before = phase === 'before';
const expected = before ? [1, 0, '대기'] : [1, 1, '진행'];
function checkTask({ patches, writes, status }) {
  assert.deepEqual([patches, writes, status], expected);
}

await observe(
  async (lab) => {
    const { pool } = lab;
    await pool.query(
      'drop table lab60.socket;create view lab60.socket as select * from public.socket_health',
    );
    const status = async () => (await pool.query(flow.nodes[1].parameters.query)).rows[0];
    const pulse = async () => (await pool.query(tick)).rows[0].recorded;
    const { control, fixture, worker } = await local(lab, phase);
    const stopFixture = fixture();
    let stop;
    const boot = async (generation) => {
      stop = worker();
      await until(
        'hello',
        async () => {
          const {
            rows: [row],
          } = await pool.query('select generation::int,connected from socket_health');
          return (
            row?.connected && row.generation === generation && (await control()).connected === 1
          );
        },
        95000,
      );
    };
    const root = { i: 0, id: 'Root', ts: '1700000000.000001', cmd: '회의록 반영해줘' };
    const approval = { i: 0, id: 'Approve', ts: '1700000002.000001', thread: root.ts, cmd: '승인' };
    const result = { ...approval, id: 'Result', ts: '1700000003.000001', cmd: '결과' };
    try {
      await boot(1);
      assert(await pulse());
      assert.equal((await status()).service_state, 'collecting');
      await control({ reset: true, events: [root] });
      await until(
        'proposal',
        async () =>
          (await pool.query("select 1 from inbox where intent='preview' and sent is not null"))
            .rowCount,
      );
      await control({ drop: true, events: [approval] });
      await until('PATCH', async () => (await control()).patches === 1, 6500);
      const [, signal] = await stop('SIGKILL');
      stop = undefined;
      assert.equal(signal, 'SIGKILL');
      await until('socket close', async () => (await control()).connected === 0);
      const held = await status();
      assert.equal(held.pending_writes, 1);
      const frozen = await control();
      checkTask(frozen);
      assert.equal(frozen.count, 1);
      console.log(
        phase,
        'PATCH 1, changes',
        frozen.writes,
        'worker killed, pending writes',
        held.pending_writes,
      );
      await boot(2);
      assert.equal((await status()).service_state, 'unconfirmed');
      await control({ events: [approval], redelivery: true });
      await until('new ACK', async () => (await control()).lastAck === 'RetryApprove');
      // Record the uncertain write before readback can resolve it.
      await until('post-restart pulse', pulse);
      const unresolved = await status();
      assert.deepEqual([unresolved.service_state, unresolved.clean_samples], ['unconfirmed', 0]);
      await control({ events: [result] });
      await until(
        'readback',
        async () =>
          (await pool.query("select 1 from inbox where intent='result' and sent is not null"))
            .rowCount,
      );
      // Keep the original 90-second retry deadline and watch the real worker poll.
      const due = (
        await pool.query(
          "select attempts, sent is null as pending from inbox where intent='approve'",
        )
      ).rows[0];
      assert.deepEqual(due, { attempts: 1, pending: true });
      console.log('readback before scheduled retry, approval attempts', due.attempts);
      await until(
        'original receipt',
        async () =>
          (
            await pool.query(
              "select 1 from inbox where intent='approve' and sent is not null and attempts=2",
            )
          ).rowCount,
        110000,
      );
      const {
        rows: [retry],
      } = await pool.query(
        "select floor(extract(epoch from sent-received))::int as seconds from inbox where intent='approve'",
      );
      assert(retry.seconds >= 90);
      console.log('approval receipt seconds', retry.seconds);
      const after = await control({ from: 1 });
      checkTask(after);
      const message = before ? '반영 여부 미확인' : '재조회 확인';
      assert.equal(after.count, 3);
      assert.equal(after.posts.length, 2);
      assert(
        after.posts.every(
          (p) => p.channel === 'CLABONLY' && p.thread_ts === root.ts && p.text.startsWith(message),
        ),
      );
      assert.deepEqual((await pool.query('select state from proposal')).rows, [
        { state: before ? 'writing' : 'applied' },
      ]);
      assert.equal((await pool.query('select 1 from inbox')).rowCount, 3);
      if (before) {
        // An unrelated event ID on a new thread must not bypass the unresolved write.
        const other = { ...root, id: 'Other', ts: '1700000010.000001' };
        const approve = {
          ...approval,
          id: 'ApproveOther',
          ts: '1700000012.000001',
          thread: other.ts,
        };
        for (const event of [other, approve]) {
          await control({ events: [event] });
          await until(
            'second thread receipt',
            async () =>
              (
                await pool.query('select 1 from inbox where event_ts=$1 and sent is not null', [
                  event.ts,
                ])
              ).rowCount,
          );
        }
        const blocked = await control({ from: 3 });
        checkTask(blocked);
        assert.equal(blocked.posts.length, 2);
        assert(blocked.posts.every((p) => p.channel === 'CLABONLY' && p.thread_ts === other.ts));
        assert(blocked.posts[0].text.includes('대기 → 진행'));
        assert(blocked.posts[1].text.startsWith(message));
        assert.deepEqual((await pool.query('select state from proposal order by thread')).rows, [
          { state: 'writing' },
          { state: 'pending' },
        ]);
      }
      await until('fresh pulse', pulse);
      const recovered = await status();
      assert.deepEqual(
        [
          recovered.service_state,
          recovered.pending_posts,
          recovered.pending_writes,
          recovered.clean_samples,
        ],
        before ? ['unconfirmed', 0, 1, 0] : ['collecting', 0, 0, 1],
      );
      console.log(
        'generation 2, replay ACK, approval replies 1, result replies 1,',
        before ? 'second approval blocked,' : '',
        recovered.service_state,
        'pending',
        recovered.pending_writes,
        'clean samples',
        recovered.clean_samples,
      );
    } finally {
      try {
        if (stop) await stop();
      } finally {
        await stopFixture();
      }
    }
  },
  readFileSync('team/schema.sql', 'utf8'),
);
