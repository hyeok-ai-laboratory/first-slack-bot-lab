import test from 'node:test';
import assert from 'node:assert/strict';
import { available } from '../experiments/8/cluster.mjs';
import { refresh } from '../experiments/18/setup.mjs';
import { pages, withdrawn, withAnswers } from '../experiments/21/setup.mjs';

async function answer(pool) {
  const { rows } = await pool.query(
    "select status,citation from lab21.answers where event_id='EvReply'",
  );
  assert.equal(rows.length, 1);
  return rows[0];
}
const unknown = { status: 'unknown', citation: null };

test(
  '수집 상태 전환과 재시작 이후에도 철회 전 복사본은 노출되지 않는다',
  { skip: !available },
  async () => {
    await withAnswers(async (lab, citation) => {
      const { pool } = lab;
      const verified = { status: 'verified', citation };
      assert.deepEqual(await answer(pool), unknown);
      assert.equal(await refresh(pool, pages), 'ready');
      assert.deepEqual(await answer(pool), verified);
      await pool.query("select lab16.begin_read('manual')");
      assert.deepEqual(
        await Promise.all(Array.from({ length: 6 }, () => answer(pool))),
        Array(6).fill(unknown),
      );
      assert.equal(await refresh(pool, [pages[1]]), 'incomplete');
      assert.deepEqual(await answer(pool), unknown);
      assert.equal(await refresh(pool, pages), 'ready');
      assert.deepEqual(await answer(pool), verified);
      assert.equal(await refresh(pool, withdrawn), 'ready');
      assert.deepEqual(await answer(pool), unknown);
      const restarted = await lab.restart();
      assert.deepEqual(await answer(restarted), unknown);
      assert.equal(await refresh(restarted, pages), 'stale');
      assert.deepEqual(await answer(restarted), unknown);
      assert.equal(await refresh(restarted, [{ ...pages[0], revision: 4 }, pages[1]]), 'ready');
      assert.deepEqual(await answer(restarted), unknown);
    });
  },
);

test(
  '같은 버전이라도 결정, 출처 또는 줄 번호가 다르면 인용을 제거한다',
  { skip: !available },
  async () => {
    await withAnswers(async ({ pool }) => {
      assert.equal(await refresh(pool, [{ ...pages[0], decision: 'A → 완료' }, pages[1]]), 'ready');
      assert.deepEqual(await answer(pool), unknown);
      await pool.query(`update lab12.note set lines=array['A → 완료'] where id='note-A';
    update lab12.proposal set target='완료',quote='A → 완료' where root_event='EvRoot'`);
      assert.equal((await answer(pool)).status, 'verified');
      for (const change of [
        "update lab12.note set id='note-B' where id='note-A'; update lab12.proposal set source='note-B' where root_event='EvRoot'",
        "update lab12.note set lines=array['extra','A → 완료'] where id='note-A'; update lab12.proposal set line_no=2 where root_event='EvRoot'",
      ]) {
        const client = await pool.connect();
        try {
          await client.query('begin');
          await client.query(change);
          assert.equal(
            (await client.query("select status from lab12.answers where event_id='EvReply'"))
              .rows[0].status,
            'verified',
          );
          assert.deepEqual(await answer(client), unknown);
        } finally {
          await client.query('rollback');
          client.release();
        }
      }
    });
  },
);

test(
  '응답 역할은 기존 복사본이나 수집 제어 함수에 접근할 수 없다',
  { skip: !available },
  async () => {
    await withAnswers(async ({ pool }) => {
      const client = await pool.connect();
      try {
        await client.query('set role workflow');
        assert.deepEqual(await answer(client), unknown);
        for (const sql of [
          'select * from lab12.answers',
          'select * from lab12.note',
          'select * from lab16.citable',
          "select lab16.begin_read('manual')",
        ]) {
          await assert.rejects(client.query(sql), { code: '42501' });
        }
      } finally {
        client.release(true);
      }
    });
  },
);
