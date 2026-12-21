import test from 'node:test';
import assert from 'node:assert/strict';
import { available } from '../experiments/8/cluster.mjs';
import { index, pages } from '../experiments/48/sample.mjs';
import { claim, trial, edited } from '../experiments/54/setup.mjs';
import { refresh } from '../experiments/18/setup.mjs';
import { link, agreement } from '../experiments/106/pair.mjs';

const suffix = '\n변경 사유 미확인 · 결정 내용만 확인했습니다.';
const other = 'f'.repeat(32);
const checkTime = '2030-01-02T00:00:00.000Z';
const pending = async (db) =>
  (await db.query('select id from lab54.pending()')).rows.map((r) => r.id);
test(
  '인용 형식은 소유자가 지정한다. 단일 출처의 시각이나 안내를 바꿀 수 없다',
  { skip: !available },
  () =>
    trial(async ({ pool }, prepare) => {
      assert(await prepare('EvSingle'));
      await pool.query("update lab54.binding set style='single'");
      assert.deepEqual(await pending(pool), []);
      await pool.query('update inbox set reply=reply||$1', [' · ' + edited + suffix]);
      assert.deepEqual(await pending(pool), ['EvSingle']);
      await pool.query("update inbox set reply=reply||'!'");
      assert.equal(await claim(pool, 'EvSingle'), 0);
    }),
);

test('두 출처 모두 검증해야 발송하며 새 충돌을 인용하지 않는다', { skip: !available }, () =>
  trial(async ({ pool }, prepare) => {
    await link(pool);
    assert.equal(await refresh(pool, [pages[0], agreement]), 'ready');
    const vectors = [...index, { ...agreement, scope: 'lab', embedding: [0.05, 0.95] }];
    assert(await prepare('EvPair', [1, 0], () => vectors));
    await pool.query(
      "update lab54.binding set style='paired', other_note=$1,other_edited=$2,other_revision=2",
      [other, checkTime],
    );
    const extra = { checkTime };
    await pool.query('update proposal set snapshot=snapshot||$1::jsonb', [extra]);
    await pool.query('update inbox set reply_snapshot=reply_snapshot||$1::jsonb,reply=reply||$2', [
      extra,
      ' · ' +
        edited +
        '\n일치한 대조 회의록 · https://www.notion.so/' +
        other +
        ' · ' +
        checkTime +
        suffix,
    ]);
    assert.deepEqual(await pending(pool), ['EvPair']);
    for (const sql of [
      'update lab54.binding set other_revision=3',
      "update lab54.binding set other_note=repeat('e',32)",
      "update lab54.binding set other_edited='changed'",
      "update inbox set reply=replace(reply,repeat('f',32),repeat('e',32))",
      "update proposal set snapshot=snapshot-'checkTime',state='applied'",
      "update inbox set reply_snapshot=reply_snapshot-'checkTime'",
      "update lab54.binding set style='single',other_revision=null,other_note=null,other_edited=null",
    ]) {
      const c = await pool.connect();
      try {
        await c.query('begin');
        await c.query(sql);
        assert.deepEqual(await pending(c), [], sql);
        assert.equal(await claim(c, 'EvPair'), 0, sql);
      } finally {
        await c.query('rollback');
        c.release();
      }
    }
    await assert.rejects(pool.query('update lab54.binding set other_note=note'), { code: '23514' });
    assert.equal(
      await refresh(pool, [pages[0], { ...agreement, revision: 3, decision: 'A → 완료' }]),
      'task_conflict',
    );
    assert.equal(await claim(pool, 'EvPair'), 0);
    assert.deepEqual(await pending(pool), []);
  }),
);
