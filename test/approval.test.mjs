import test from 'node:test';
import assert from 'node:assert/strict';
import { available, cluster, seed } from '../experiments/8/cluster.mjs';
import flow from '../workflows/approval-recovery.json' with { type: 'json' };

const decide = async (db, id, action = 'approve', actor = 'reviewer', target = id) =>
  (await db.query('select lab8.decide($1,$2,$3,$4) as outcome', [id, actor, target, action]))
    .rows[0].outcome;
const receipt = async (db, id) =>
  (await db.query('select state,status,revision,verified from lab8.receipt where id=$1', [id]))
    .rows[0];
const untouched = (state) => ({ state, status: '대기', revision: 1, verified: false });
const applied = { state: 'applied', status: '진행', revision: 2, verified: true };

test(
  'PostgreSQL 승인과 실패 복구',
  { skip: !available && 'PostgreSQL 서버 도구 필요' },
  async (t) => {
    await cluster(async ({ pool, restart }) => {
      await t.test('내보낸 n8n 쿼리의 최초 실행과 중복 실행', async () => {
        await seed(pool, 'sample');
        const [write, read] = flow.nodes
          .filter((n) => n.type === 'n8n-nodes-base.postgres')
          .map((n) => n.parameters.query);
        for (const outcome of ['applied', 'already_applied']) {
          assert.deepEqual((await pool.query(write)).rows, [{ outcome }]);
          assert.deepEqual((await pool.query(read)).rows, [applied]);
        }
      });
      await t.test(
        '워크플로 역할은 직접 쓰지 못하고 승인 함수와 이력 조회만 사용한다',
        async () => {
          const client = await pool.connect();
          try {
            await client.query('set role workflow');
            await assert.rejects(client.query("update lab8.task set status='완료'"), {
              code: '42501',
            });
            await assert.rejects(client.query("update lab8.proposal set state='pending'"), {
              code: '42501',
            });
            assert.equal(await decide(client, 'sample'), 'already_applied');
            assert.deepEqual(await receipt(client, 'sample'), applied);
          } finally {
            client.release(true);
          }
        },
      );
      await t.test('권한·대상·행동 불일치와 알 수 없는 제안은 거부', async () => {
        await seed(pool, 'scope');
        for (const args of [
          ['scope', 'approve', 'other'],
          ['scope', 'approve', null],
          ['scope', 'approve', 'reviewer', 'sample'],
          ['missing'],
          ['scope', 'unknown'],
          ['scope', null],
        ]) {
          assert.equal(await decide(pool, ...args), 'denied');
        }
        assert.deepEqual(await receipt(pool, 'scope'), untouched('pending'));
      });
      await t.test('반려·보류·수정 요청 뒤 이전 승인 재생 차단', async () => {
        for (const [action, state] of [
          ['reject', 'rejected'],
          ['hold', 'held'],
          ['edit', 'revision_requested'],
        ]) {
          await seed(pool, action);
          assert.equal(await decide(pool, action, action), state);
          assert.equal(await decide(pool, action), 'already_' + state);
          assert.deepEqual(await receipt(pool, action), untouched(state));
        }
      });
      await t.test('원문·확정·버전·업무 변경은 현재 값 보존', async () => {
        for (const [id, sql] of [
          ['rev', 'note set revision=2'],
          ['cancel', 'note set confirmed=false'],
          ['text', "note set decision='변경'"],
          ['task', 'task set revision=2'],
          ['status', "task set status='보류'"],
        ]) {
          await seed(pool, id);
          await pool.query('update lab8.' + sql + ' where id=$1', [id]);
          const old = await receipt(pool, id);
          assert.equal(await decide(pool, id), 'stale');
          assert.deepEqual(await receipt(pool, id), { ...old, state: 'stale' });
        }
      });
      await t.test('6개 연결의 동시 요청과 단순 반복 쓰기 비교', async () => {
        await seed(pool, 'baseline');
        await seed(pool, 'parallel');
        const clients = [];
        try {
          for (let i = 0; i < 6; i++) clients.push(await pool.connect());
          await Promise.all(
            clients.map((c) =>
              c.query("update lab8.task set status='진행',revision=revision+1 where id='baseline'"),
            ),
          );
          assert.equal((await receipt(pool, 'baseline')).revision, 7);
          const results = await Promise.all(clients.map((c) => decide(c, 'parallel')));
          assert.equal(results.filter((x) => x === 'applied').length, 1);
          assert.equal(results.filter((x) => x === 'already_applied').length, 5);
          assert.deepEqual(await receipt(pool, 'parallel'), applied);
        } finally {
          for (const client of clients) client.release();
        }
      });
      await t.test('서로 다른 승인도 같은 업무 버전에 한 번만 반영', async () => {
        await seed(pool, 'shared');
        await pool.query(
          "insert into lab8.proposal select 'second',reviewer,note_id,note_revision,task_id,task_revision,before_status,after_status,state from lab8.proposal where id='shared'",
        );
        assert.deepEqual(
          (
            await Promise.all(
              ['shared', 'second'].map((id) => decide(pool, id, 'approve', 'reviewer', 'shared')),
            )
          ).sort(),
          ['applied', 'stale'],
        );
        assert.equal((await receipt(pool, 'shared')).revision, 2);
      });
      await t.test('업무 갱신 뒤 이력 기록 실패 시 전체 롤백', async () => {
        await seed(pool, 'fault');
        await pool.query(
          "alter table lab8.proposal add constraint inject_failure check(id <> 'fault' or state <> 'applied')",
        );
        await assert.rejects(decide(pool, 'fault'), { code: '23514' });
        assert.deepEqual(await receipt(pool, 'fault'), untouched('pending'));
        await pool.query('alter table lab8.proposal drop constraint inject_failure');
        assert.equal(await decide(pool, 'fault'), 'applied');
      });
      await t.test('커밋 응답을 버리고 DB 재시작 후 재조회 및 후속 변경 보호', async () => {
        await seed(pool, 'lost');
        await decide(pool, 'lost');
        pool = await restart();
        assert.deepEqual(await receipt(pool, 'lost'), applied);
        assert.equal(await decide(pool, 'lost'), 'already_applied');
        await pool.query("update lab8.task set status='완료', revision=3 where id='lost'");
        assert.equal(await decide(pool, 'lost'), 'already_applied');
        assert.deepEqual(await receipt(pool, 'lost'), {
          state: 'applied',
          status: '완료',
          revision: 3,
          verified: false,
        });
      });
    });
  },
);
