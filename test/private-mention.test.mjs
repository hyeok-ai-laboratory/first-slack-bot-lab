import assert from 'node:assert/strict';
import test from 'node:test';
import { available, cluster } from '../experiments/8/cluster.mjs';
import { fixtures, selectMentions } from '../experiments/10/mention.mjs';
import flow from '../workflows/private-mention.json' with { type: 'json' };
const [start, sample, filter, save] = flow.nodes;
const { channel, events } = fixtures();
const root = {
  event_id: 'EvRoot',
  channel: 'CLABONLY',
  thread_ts: '1700000000.000001',
  intent: 'preview',
};
const follow = { ...root, event_id: 'EvReply', intent: 'why' };

test('수동 입력의 가상 이벤트 11개 중 3개만 수신함으로 전달한다', () => {
  assert.equal(flow.active, false);
  assert.equal(start.type, 'n8n-nodes-base.manualTrigger');
  assert.ok(sample.parameters.jsCode.startsWith(fixtures.toString()));
  assert.ok(filter.parameters.jsCode.startsWith(selectMentions.toString()));
  const items = new Function(sample.parameters.jsCode)();
  const run = new Function('$input', filter.parameters.jsCode);
  assert.equal(events.filter((e) => e.event.type === 'app_mention').length, 11);
  assert.deepEqual(run({ all: () => items }), [{ json: { events: [root, follow, root] } }]);
  assert.throws(() => run({ all: () => [...items, ...items] }), /단일 묶음/);
});

test('공개·공유·DM·보관·메타데이터 누락과 잘못된 채널은 모두 차단한다', () => {
  for (const [key, value] of Object.entries(channel)) {
    for (const wrong of [undefined, null, typeof value === 'boolean' ? !value : 'OTHER']) {
      assert.deepEqual(selectMentions({ ...channel, [key]: wrong }, events), [], key);
    }
  }
  assert.deepEqual(selectMentions(null, events), []);
});

test('외부 팀·알 수 없는 입력·잘못된 스레드·최상위 꼬리질문은 버린다', () => {
  const [base, reply] = events;
  const invalid = [
    null,
    {},
    { ...base, type: 'message' },
    { ...base, event_id: ['EvRoot'] },
    { ...base, event_id: '' },
    { ...base, is_ext_shared_channel: undefined },
    ...[
      { type: 'message' },
      { subtype: 'bot_message' },
      { ts: 0 },
      { thread_ts: null },
      { thread_ts: '1800000000.000000' },
      { text: reply.event.text },
      { text: '<@UOTHER> 회의록 반영해줘' },
    ].map((p) => ({ ...base, event: { ...base.event, ...p } })),
  ];
  assert.deepEqual(selectMentions(channel, invalid), []);
});

test(
  '6개 동시 재전송과 DB 재시작 뒤에도 원래 스레드의 두 건만 유지한다',
  { skip: !available && 'PostgreSQL 서버 도구 필요' },
  async () => {
    await cluster(
      async ({ pool, restart }) => {
        const run = async (rows) =>
          (await pool.query(save.parameters.query, [JSON.stringify(rows)])).rows[0].inserted;
        const rows = selectMentions(channel, events);
        const counts = await Promise.all(
          Array.from({ length: 6 }, (_, i) => run(i % 2 ? [follow, root] : rows)),
        );
        assert.deepEqual(counts.sort(), [0, 0, 0, 0, 0, 2]);
        assert.equal(await run([]), 0);
        await assert.rejects(run([{ ...root, event_id: 'EvOther', channel: 'COTHER' }]), {
          code: '23514',
        });
        // Reproduce a slow socket close after the pool has removed its idle clients.
        const client = await pool.connect();
        const end = client.end.bind(client);
        let closed = false;
        client.once('end', () => {
          closed = true;
        });
        client.end = (callback) => setTimeout(() => end(callback), 80);
        client.release();
        pool = await restart();
        assert.equal(closed, true);
        assert.equal(await run(rows), 0);
        assert.deepEqual((await pool.query('select * from lab10.inbox order by event_id')).rows, [
          follow,
          root,
        ]);
      },
      new URL('../experiments/10/inbox.sql', import.meta.url),
    );
  },
);

test('스레드 내부의 새 반영 요청은 원본과 내보낸 노드 모두 거부한다', () => {
  const {
    channel,
    events: [root, reply],
  } = fixtures();
  const events = [{ ...reply, event: { ...reply.event, text: root.event.text } }];
  assert.deepEqual(selectMentions(channel, events), []);
  const run = new Function(
    '$input',
    flow.nodes.find((node) => node.id === 'filter').parameters.jsCode,
  );
  assert.deepEqual(run({ all: () => [{ json: { channel, events } }] }), [{ json: { events: [] } }]);
});
