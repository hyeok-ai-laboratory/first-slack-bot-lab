import test from 'node:test';
import assert from 'node:assert/strict';
import { available } from '../experiments/8/cluster.mjs';
import { observe, socket, tick } from '../experiments/60/setup.mjs';
import { configure } from '../experiments/64/local.mjs';

test('업무 응답 유실 실험은 모의 업무 저장 지점이 한 곳일 때만 소속 오류를 주입한다', () => {
  const adapt = (code) =>
    configure('fixture.mjs', code, '127.0.0.1:27001', '/tmp/lab', 27002, 'tasks');
  const header = "const url='ws://fixture:8080';server.listen(8080);";
  const point = 'tasks.set(key, row);';
  const changed = adapt(header + point + 'if(drop)return res.destroy();');
  assert(changed.includes(point + " if (drop) fault = 'database';"));
  assert(changed.includes('return res.destroy();'));
  assert.throws(() => adapt(header), /unexpected mock source/);
  assert.throws(() => adapt(header + point + point), /unexpected mock source/);
});

test(
  '같은 상태인 회의록 제안과 새 업무 쓰기를 각각 집계하고 다른 상태는 제외한다',
  { skip: !available },
  () =>
    observe(
      async ({ pool }) => {
        await pool.query(`insert into proposal values('writing'),('pending');
 insert into task_requests values('writing'),('writing'),('pending'),('held'),('applied')`);
        await socket(pool, true);
        await pool.query(tick);
        const read = async () =>
          (
            await pool.query(
              'select service_state,pending_writes,clean_samples::int from lab60.current_report()',
            )
          ).rows[0];
        assert.deepEqual(await read(), {
          service_state: 'unconfirmed',
          pending_writes: 3,
          clean_samples: 0,
        });
        assert.equal((await pool.query('select writes from lab60.sample')).rows[0].writes, 3);
        await pool.query("update proposal set state='applied'");
        assert.equal((await read()).pending_writes, 2);
        await pool.query("update task_requests set state='applied' where state='writing'");
        assert.deepEqual(await read(), {
          service_state: 'unconfirmed',
          pending_writes: 0,
          clean_samples: 0,
        });
      },
      `create table inbox(sent timestamptz,sending timestamptz,legacy_hold boolean,suppressed_at timestamptz,attempts int,next_try timestamptz);
create table proposal(state text);
create table task_requests(state text);`,
    ),
);
