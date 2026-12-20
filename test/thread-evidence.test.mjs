import test from 'node:test';
import assert from 'node:assert/strict';
import { available } from '../experiments/8/cluster.mjs';
import { withSample } from '../experiments/12/sample.mjs';
import flow from '../workflows/thread-evidence.json' with { type: 'json' };
const [start, read] = flow.nodes;
const query = read.parameters.query;

test('수동 조회만 연결하고 실패 시 보관된 근거를 반환하지 않는다', () => {
  assert.equal(flow.active, false);
  assert.equal(start.type, 'n8n-nodes-base.manualTrigger');
  assert.equal(flow.connections[start.name].main[0][0].node, read.name);
  assert.equal(read.type, 'n8n-nodes-base.postgres');
  assert.equal(read.onError, undefined);
  assert.equal(flow.connections[read.name], undefined);
});

test(
  '스레드별 근거와 현재 원문을 확인하고 읽기 권한을 제한한다',
  { skip: !available },
  async () => {
    await withSample(async ({ pool, restart }, citation) => {
      const { rows } = await pool.query(query);
      assert.deepEqual(rows[0], {
        event_id: 'EvReply',
        channel: 'CLABONLY',
        thread_ts: '1700000000.000001',
        status: 'verified',
        citation,
      });
      assert.deepEqual(
        rows.slice(1).map((r) => r.event_id),
        ['Conflict', 'Draft', 'Edited', 'Missing', 'Moved', 'Orphan', 'Stale'].map(
          (label) => 'EvReply' + label,
        ),
      );
      for (const row of rows.slice(1)) {
        assert.equal(row.status, 'unknown');
        assert.equal(row.citation, null);
      }
      const client = await pool.connect();
      try {
        await client.query('set role workflow');
        assert.deepEqual((await client.query(query)).rows, rows);
        for (const command of [
          'select * from lab12.note',
          'select * from lab12.proposal',
          'select event_id from lab10.inbox',
          'delete from lab12.note',
          'insert into lab10.inbox default values',
        ]) {
          await assert.rejects(client.query(command), { code: '42501' });
        }
      } finally {
        client.release(true);
      }
      await pool.query("update lab12.note set confirmed=false where id='note-A'");
      const recovered = await restart();
      const answers = await Promise.all(Array.from({ length: 6 }, () => recovered.query(query)));
      for (const answer of answers) {
        assert.equal(answer.rows.length, 8);
        assert.ok(answer.rows.every((r) => r.status === 'unknown' && r.citation === null));
      }
    });
  },
);

test(
  '다른 스레드도 유효할 때 섞이지 않고, 원 요청 중복과 인용 위조를 차단한다',
  { skip: !available },
  async () => {
    await withSample(async ({ pool }) => {
      await pool.query("update lab12.note set confirmed=true where id='note-Draft'");
      const get = async () =>
        (await pool.query(query)).rows
          .filter((r) => r.citation)
          .map((r) => [r.event_id, r.citation.quote]);
      const draft = ['EvReplyDraft', 'Draft → 진행'];
      assert.deepEqual(await get(), [['EvReply', 'A → 진행'], draft]);
      await pool.query("update lab12.proposal set task='B' where root_event='EvRoot'");
      assert.deepEqual(await get(), [draft]);
      await pool.query("update lab12.proposal set task='A' where root_event='EvRoot'");
      await pool.query(
        "insert into lab10.inbox select 'EvDuplicate',channel,thread_ts,intent from lab10.inbox where event_id='EvRoot'",
      );
      assert.deepEqual(await get(), [draft]);
    });
  },
);
