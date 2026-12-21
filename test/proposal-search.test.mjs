import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { available } from '../experiments/8/cluster.mjs';
import { trial, claim, edited } from '../experiments/54/setup.mjs';
import { matchQuestion } from '../experiments/50/search.mjs';

test('확인된 제안과 승인 접수를 등록과 발송 시 다시 검사한다', { skip: !available }, () =>
  trial(async (lab) => {
    const { pool } = lab;
    const snapshot = {
      name: 'A',
      before: '대기',
      after: '진행',
      quote: 'A → 진행',
      noteTime: edited,
      taskTime: '1',
    };
    const actual = { ...snapshot, before: '진행', taskTime: '2' };
    const citation = '확정 회의록 “A → 진행” · https://www.notion.so/' + 'c'.repeat(32);
    const preview =
      'A · 대기 → 진행\n' +
      citation +
      '\n30분 안에 이 스레드에서 봇을 멘션해 승인, 보류, 수정 요청, 반려 중 하나를 입력하세요.';
    const why = citation + ' · ' + edited + '\n변경 사유 미확인 · 결정 내용만 확인했습니다.';
    await pool.query("delete from proposal;update lab54.binding set style='single'");
    await pool.query(
      "insert into proposal(scope,thread,actor,snapshot) values('lab','1700000000.000001','U',$1)",
      [snapshot],
    );
    await pool.query(
      `insert into inbox(id,scope,thread,actor,intent,event_ts,reply,reply_snapshot,sent,response_ts,receipt_verified)
 values ('R','lab','1700000000.000001','U','preview','1700000000.000001',$1,$2,now(),'1700000001.000001',true),
 ('Q','lab','1700000000.000001','U','why','1700000002.000001',$3,$2,null,null,false)`,
      [preview, snapshot, why],
    );
    for (const path of ['150/lookup', '154/bind'])
      await pool.query(
        readFileSync(new URL('../experiments/' + path + '.sql', import.meta.url), 'utf8'),
      );
    const bind = async (db) => (await db.query('select lab154.bind_questions() as n')).rows[0].n;
    assert.equal(await bind(pool), 0);
    await pool.query(
      readFileSync(new URL('../experiments/160/proposal.sql', import.meta.url), 'utf8'),
    );
    async function deny(mutations, id, matched = false) {
      const db = await pool.connect();
      try {
        for (const sql of mutations) {
          await db.query('begin');
          try {
            assert.equal((await db.query(sql)).rowCount, 1);
            assert.equal(
              (await db.query('select 1 from lab160.proposal_requests where id=$1', [id])).rowCount,
              0,
              sql,
            );
            if (!matched) assert.equal(await bind(db), 0, sql);
            assert.equal(await claim(db, id), 0, sql);
          } finally {
            await db.query('rollback');
          }
        }
      } finally {
        db.release();
      }
    }
    async function match(id) {
      assert.equal(await bind(pool), 1);
      assert.equal(await bind(pool), 0);
      assert.equal(await claim(pool, id), 0);
      const q = (
        await pool.query('select event_id,ticket from lab50.question where event_id=$1', [id])
      ).rows[0];
      assert(await matchQuestion(lab, q, [1, 0]));
      assert.equal(
        (await pool.query('select 1 from lab54.pending() where id=$1', [id])).rowCount,
        1,
      );
    }
    const invalid = [
      "update inbox set receipt_verified=false where id='R'",
      "update inbox set reply=reply||'x' where id='R'",
      "update inbox set actor='U2' where id='R'",
      "update inbox set scope='bad' where id='R'",
      "update inbox set response_ts='1700000002.000001' where id='R'",
      "update inbox set reply_snapshot='{}' where id='R'",
      "update inbox set reply=reply||'x' where id='Q'",
      "update proposal set state='rejected'",
      "update proposal set created=now()-interval '31 minutes'",
      "update lab54.binding set edited='other'",
    ];
    await deny(invalid, 'Q');
    await match('Q');
    await deny(invalid, 'Q', true);
    assert.equal(await claim(pool, 'Q'), 1);
    await pool.query("update proposal set state='applied'");
    await pool.query(
      `insert into inbox(id,scope,thread,actor,intent,event_ts,reply,reply_snapshot,sent,response_ts,receipt_verified)
 values ('A','lab','1700000000.000001','U','approve','1700000003.000001','재조회 확인 · A 상태 진행',$1,now(),'1700000004.000001',true),
 ('After','lab','1700000000.000001','U','why','1700000005.000001',$2,$1,null,null,false)`,
      [actual, why],
    );
    const changed = [
      "update inbox set receipt_verified=false where id='A'",
      "update inbox set intent='result' where id='A'",
      "update inbox set response_ts='1700000006.000001' where id='A'",
      "update inbox set event_ts='1700000000.000002' where id='A'",
      'update inbox set reply_snapshot=reply_snapshot||\'{"taskTime":"3"}\' where id=\'After\'',
      "update inbox set reply=reply||'x' where id='A'",
      "update inbox set actor='U2' where id='A'",
      "update proposal set state='writing'",
    ];
    await deny(changed, 'After');
    await match('After');
    await deny(changed, 'After', true);
    const results = await Promise.all(Array.from({ length: 6 }, () => claim(pool, 'After')));
    assert.equal(
      results.reduce((a, b) => a + b),
      1,
    );

    await pool.query(`insert into inbox(id,scope,thread,actor,intent,event_ts,reply)
      values ('Notice','lab','1700000000.000001','U','why','1700000007.000001',
      '반영 여부 미확인 — 중복 변경을 막기 위해 재시도하지 않았습니다. 같은 스레드에서 봇을 멘션해 결과를 요청하세요.')`);
    assert.equal(await claim(pool, 'Notice'), 0);
    for (const path of ['158/notice', '162/notice'])
      await pool.query(
        readFileSync(new URL('../experiments/' + path + '.sql', import.meta.url), 'utf8'),
      );
    assert.equal(await bind(pool), 0);
    assert.equal((await pool.query("select 1 from lab54.pending() where id='Notice'")).rowCount, 0);
    await deny(
      [
        "update inbox set reply=reply||'x' where id='Notice'",
        "update inbox set reply_snapshot='{}' where id='Notice'",
        "update inbox set actor='U2' where id='Notice'",
        "update inbox set receipt_verified=false where id='R'",
        "update inbox set reply=reply||'x' where id='R'",
        "update inbox set reply_snapshot='{}' where id='A'",
        "update inbox set receipt_verified=false where id='A'",
        "update inbox set response_ts='1700000007.000001' where id='A'",
        "update inbox set scope='other' where id='A'",
        "update proposal set state='writing'",
        "update proposal set state='rejected'",
        "insert into lab50.question select 'Notice',channel,thread,actor,ticket,source,revision,quote,matched from lab50.question where event_id='After'",
      ],
      'Notice',
    );
    const fresh = await lab.restart();
    const sent = await Promise.all(Array.from({ length: 6 }, () => claim(fresh, 'Notice')));
    assert.equal(
      sent.reduce((a, b) => a + b),
      1,
    );
  }),
);
