import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { writeFileSync, existsSync, mkdtempSync, rmSync, appendFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { available, cluster } from '../experiments/8/cluster.mjs';
import { startupCause } from '../experiments/40/startup.mjs';

test(
  '포트 점유 상태에서 다른 포트로 기동하고 재시작 뒤 같은 DB를 읽는다',
  { skip: !available },
  async (t) => {
    const listener = createServer((socket) => socket.destroy());
    listener.listen(0, '127.0.0.1');
    await once(listener, 'listening');
    t.after(() => listener.close());
    const occupied = listener.address().port;
    let home;
    await cluster(async (lab) => {
      home = lab.home;
      const { pool, config, restart } = lab;
      const port = config.port;
      assert.notEqual(port, occupied);
      await pool.query("insert into lab8.task values('A',1,'대기')");
      const db = await restart();
      assert.deepEqual(
        (await db.query("select inet_server_port() as port, revision from lab8.task where id='A'"))
          .rows,
        [{ port, revision: 1 }],
      );
      // Inject an occupied endpoint for the next start, with a misleading older log.
      appendFileSync(join(home, 'db-2.log'), 'could not create shared memory segment\n');
      config.port = occupied;
      await assert.rejects(restart(), { message: 'PostgreSQL restart failed: port_busy' });
    });
    assert.equal(existsSync(home), false);
  },
);

test('현재 기동 로그만 분류하고 로그 본문과 경로를 노출하지 않는다', (t) => {
  const home = mkdtempSync(join(tmpdir(), 'diagnosis-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const path = join(home, 'sample');
  assert.equal(startupCause(path), 'log_unavailable');
  for (const [line, expected] of [
    [
      'could not create shared memory segment: No space left on device',
      'shared_memory_or_semaphores',
    ],
    ['could not open file: No space left on device', 'no_space'],
    ['FATAL: unexpected', 'unclassified'],
  ]) {
    writeFileSync(path, 'synthetic-private-marker ' + line);
    assert.equal(startupCause(path), expected);
  }
});
