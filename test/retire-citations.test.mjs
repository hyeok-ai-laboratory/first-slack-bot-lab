import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { available } from '../experiments/8/cluster.mjs';
import { refresh } from '../experiments/18/setup.mjs';
import { pages } from '../experiments/48/sample.mjs';
import { trial, claim } from '../experiments/54/setup.mjs';
import flow from '../workflows/retire-citations.json' with { type: 'json' };

const retire = async (db) => (await db.query(flow.nodes[1].parameters.query)).rows[0].retired;
test(
  '이전 수집의 인용만 종료하고 경합, 미확인 발송과 다른 범위는 보존한다',
  { skip: !available },
  () =>
    trial(async ({ pool, restart }, prepare) => {
      await pool.query(
        readFileSync(new URL('../experiments/114/retire.sql', import.meta.url), 'utf8'),
      );
      const cases = {
        Sent: 'sent=now()',
        Receipt: "response_ts='1700000000.000010'",
        Verified: 'receipt_verified=true',
        Legacy: 'legacy_hold=true',
        Other: "scope='other'",
        Actor: "actor='other'",
        Thread: "thread='other'",
        Intent: "intent='preview'",
        Missing: 'reply_snapshot=null',
        Closed: "suppressed_at='2025-01-01'::timestamptz",
      };
      for (const id of [...Object.keys(cases), 'Sending', 'Locked', 'First', 'Second'])
        assert(await prepare(id));
      assert.equal(await prepare('Wrong', [0, 1]), false);
      for (const [id, set] of Object.entries(cases))
        await pool.query('update inbox set ' + set + ' where id=$1', [id]);
      assert.equal(await claim(pool, 'Sending'), 1);
      assert.equal(await retire(pool), 0);
      assert.equal(await refresh(pool, pages), 'ready');
      assert(await prepare('Current'));
      const excluded = async (db) =>
        (
          await db.query(
            "select * from inbox where id not in ('Locked','First','Second') order by id",
          )
        ).rows;
      const before = await excluded(pool);
      const blocker = await pool.connect();
      const collector = await pool.connect();
      try {
        await blocker.query('begin');
        await blocker.query("select 1 from inbox where id='Locked' for update");
        await collector.query('set role workflow');
        await collector.query("set statement_timeout='3s'");
        await assert.rejects(collector.query('update inbox set suppressed_at=now()'), {
          code: '42501',
        });
        assert.equal(await retire(collector), 2);
        assert.equal(await retire(collector), 0);
      } finally {
        await blocker.query('rollback');
        blocker.release();
        collector.release(true);
      }
      const counts = await Promise.all(Array.from({ length: 6 }, () => retire(pool)));
      assert.equal(
        counts.reduce((a, b) => a + b),
        1,
      );
      const db = await restart();
      assert.equal(await retire(db), 0);
      assert.deepEqual(await excluded(db), before);
      const rows =
        await db.query(`select id from inbox where suppressed_at is not null and id<>'Closed'
 and sent is null and sending is null and response_ts is null and not receipt_verified order by id`);
      assert.deepEqual(
        rows.rows.map((r) => r.id),
        ['First', 'Locked', 'Second'],
      );
      assert.equal(await claim(db, 'First'), 0);
      assert.equal(await claim(db, 'Current'), 1);
    }),
);

test('한 번에 최대 50건만 종료하고 뒷묶음은 재실행으로 처리한다', { skip: !available }, () =>
  trial(async ({ pool }, prepare) => {
    await pool.query(
      readFileSync(new URL('../experiments/114/retire.sql', import.meta.url), 'utf8'),
    );
    assert(await prepare('Seed'));
    await pool.query(`insert into inbox(id,scope,thread,actor,intent,reply,reply_snapshot)
 select 'Extra'||i,scope,thread,actor,intent,reply,reply_snapshot from inbox cross join generate_series(1,50) i where id='Seed';
 insert into lab50.question(event_id,channel,thread,actor,ticket,source,revision,quote,matched)
 select 'Extra'||i,channel,thread,actor,ticket,source,revision,quote,matched from lab50.question cross join generate_series(1,50) i where event_id='Seed';`);
    assert.equal(await refresh(pool, pages), 'ready');
    assert.equal(await retire(pool), 50);
    assert.equal(await retire(pool), 1);
    assert.equal(await retire(pool), 0);
  }),
);
