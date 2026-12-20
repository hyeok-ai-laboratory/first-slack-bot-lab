import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import assert from 'node:assert/strict';
import { available } from '../experiments/8/cluster.mjs';
import { refresh } from '../experiments/18/setup.mjs';
import { withdrawn } from '../experiments/48/sample.mjs';
import { trial, claim } from '../experiments/54/setup.mjs';
import flow from '../workflows/citation-dispatch.json' with { type: 'json' };

const read = async (db) => (await db.query(flow.nodes[1].parameters.query)).rows;

test('스레드 인용 발송 직전 재검사', { skip: !available }, async (t) =>
  trial(async (lab, prepare) => {
    const { pool } = lab;
    const first = 'EvReady';
    assert(await prepare(first));
    await t.test('워크플로에는 후보 번호만 공개한다', async () => {
      const c = await pool.connect();
      try {
        await c.query('set role workflow');
        assert.deepEqual(await read(c), [{ id: first }]);
        for (const source of [
          'inbox',
          'proposal',
          'lab54.binding',
          'lab54.candidates',
          'lab50.question',
          "lab50.answer('a','b','c','d')",
        ])
          await assert.rejects(c.query('select * from ' + source), { code: '42501' });
        await assert.rejects(claim(c, first), { code: '42501' });
      } finally {
        c.release(true);
      }
    });
    await t.test(
      '후보 조회 후 문구, 요청자, 원문, 상태나 대상이 바뀌면 선점하지 않는다',
      async () => {
        for (const mutation of [
          "update inbox set reply=reply||'!'",
          "update inbox set actor='User1'",
          "update inbox set thread='Thread2'",
          "update inbox set scope='other'",
          'update inbox set reply_snapshot=null',
          "update proposal set state='held'",
          "update proposal set created=now()-interval '31 minutes'",
          'update lab50.root set active=false',
          'update lab54.binding set revision=revision+1',
          "update lab54.binding set edited='changed'",
          "update lab54.binding set note='other'",
        ]) {
          const c = await pool.connect();
          try {
            await c.query('begin');
            assert.deepEqual(await read(c), [{ id: first }]);
            await c.query(mutation);
            assert.deepEqual(await read(c), [], mutation);
            assert.equal(await claim(c, first), 0, mutation);
          } finally {
            await c.query('rollback');
            c.release();
          }
        }
        assert.equal(
          (await pool.query("update inbox set sending=now(),reply='other'")).rowCount,
          0,
        );
        const attempts = await Promise.all(Array.from({ length: 6 }, () => claim(pool, first)));
        assert.equal(
          attempts.reduce((a, b) => a + b),
          1,
        );
      },
    );
    await t.test(
      '재수집 철회 후 저장된 본문과 중복 발송 표시를 재시작으로 되살리지 않는다',
      async () => {
        assert(await prepare('EvLate'));
        assert.equal(await prepare('EvMismatch', [0, 1]), false);
        assert.deepEqual(await read(pool), [{ id: 'EvLate' }]);
        const collector = await pool.connect();
        const sender = await pool.connect();
        try {
          await collector.query('begin');
          await collector.query("select lab16.begin_read('manual')");
          const late = claim(sender, 'EvLate');
          try {
            const deadline = Date.now() + 5000;
            while (true) {
              const blocked = await collector.query(
                'select pg_backend_pid()=any(pg_blocking_pids($1)) as waiting',
                [sender.processID],
              );
              if (blocked.rows[0].waiting) break;
              assert(Date.now() < deadline, '발송이 재수집 잠금을 기다리지 않음');
              await delay(10);
            }
          } finally {
            await collector.query('commit');
            assert.equal(await late, 0);
          }
        } finally {
          collector.release(true);
          sender.release(true);
        }
        assert.equal(await refresh(pool, withdrawn), 'ready');
        const db = await lab.restart();
        assert.deepEqual(await read(db), []);
        for (const event of [first, 'EvLate', 'EvMismatch'])
          assert.equal(await claim(db, event), 0);
        assert.equal(
          (await db.query('select id from inbox where sending is not null')).rowCount,
          1,
        );
      },
    );
  }),
);
