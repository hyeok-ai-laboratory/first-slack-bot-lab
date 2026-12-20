import assert from 'node:assert/strict';
import test from 'node:test';
import { available } from '../experiments/8/cluster.mjs';
import { samples } from '../experiments/24/sample.mjs';
import { briefing, collect, refresh } from '../experiments/36/briefing.mjs';
import { sample } from '../experiments/36/sample.mjs';
import flow from '../workflows/safe-briefing.json' with { type: 'json' };

const query = flow.nodes[1].parameters.query;
const empty = {
  model: 'waiting',
  coverage: 'unknown',
  task: null,
  issue: null,
  pr: null,
  project: null,
};
const linked = {
  ...empty,
  coverage: 'linked',
  task: '진행',
  pr: 'MERGED',
  issue: 'OPEN',
  project: '대기',
};
async function check(pool, row) {
  assert.deepEqual((await pool.query(query)).rows, [row]);
}
const scenario = (name, run) => test(name, { skip: !available }, () => briefing(run));

test('격리 실패, 확정 철회, 제목이나 상태 오염 시 업무와 연결 정보를 함께 버린다', () => {
  for (const change of [
    (x) => (x.note.parent.database_id = 'other'),
    (x) => (x.task.parent.data_source_id = 'other'),
    (x) => (x.note.properties.확정.checkbox = false),
    (x) => (x.task.archived = true),
    (x) => (x.task.properties.제목.title[0].plain_text = 'foreign'),
    (x) => x.task.properties.상태.rich_text.push(null),
    (x) => (x.task.properties.상태.rich_text[0].plain_text = 'foreign'),
    (x) => (x.task.properties.상태.rich_text = [null]),
  ]) {
    const x = sample();
    change(x);
    assert.deepEqual(collect(x.note, x.task, x.github), {});
  }
});

test('GitHub의 부분 응답과 연결 오류는 확인된 업무에 영향을 주지 않는다', () => {
  const { note, task } = sample();
  for (const { github } of samples().slice(1, 6))
    assert.deepEqual(collect(note, task, github), { task: '진행' });
});

scenario(
  '수집에 실패하거나 오래된 응답이 늦게 도착하면 직전 성공값을 표시하지 않는다',
  async ({ pool }) => {
    await check(pool, empty);
    await refresh(pool, sample);
    await check(pool, linked);
    await assert.rejects(
      refresh(pool, async () => {
        await check(pool, empty);
        throw Error('read failed');
      }),
      /read failed/,
    );
    await check(pool, empty);
    const delayed = await refresh(pool, async () => {
      await refresh(pool, () => ({ ...sample(), github: null }));
      return sample();
    });
    assert.equal(delayed, 0);
    await check(pool, { ...empty, coverage: 'task_only', task: '진행' });
    await refresh(pool, sample);
    await check(pool, linked);
  },
);

scenario(
  '수집 시작 기준 5분 경계와 미래 시각을 검사하고 읽기 역할의 원본 접근을 차단한다',
  async ({ pool }) => {
    const shift = (seconds) =>
      pool.query('update lab14.scenario set observed_at=observed_at+make_interval(secs=>$1)', [
        seconds,
      ]);
    await refresh(pool, async () => {
      await shift(299);
      return sample();
    });
    await check(pool, linked);
    await shift(1);
    await check(pool, empty);
    await shift(-301);
    await check(pool, empty);
    await refresh(pool, sample);
    const c = await pool.connect();
    try {
      await c.query('set role workflow');
      await check(c, linked);
      for (const sql of [
        'select * from lab36.latest',
        'delete from lab36.latest',
        'select * from lab34.claim()',
        'select lab14.tick()',
      ])
        await assert.rejects(c.query(sql), { code: '42501' });
    } finally {
      c.release(true);
    }
  },
);
