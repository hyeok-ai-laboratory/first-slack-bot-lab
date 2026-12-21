import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { controlled } from '../32/setup.mjs';
import { session } from '../32/ssh.mjs';
import { local } from '../64/local.mjs';
import { until } from '../74/events.mjs';
await controlled(async (lab) => {
  const cmd = await session(lab);
  // The disposable owner is named lab8. Keep #8's lab8.proposal separate.
  await lab.pool.query('alter role lab8 set search_path=public');
  let pool = await lab.restart();
  await pool.query(readFileSync('team/schema.sql', 'utf8'));
  const { fixture, worker, control } = await local(lab, 'tasks');
  const stopFixture = fixture();
  let stop,
    seq = 0;
  const stamp = () => (Date.now() / 1000).toFixed(3) + String(seq).padStart(3, '0');
  async function start() {
    const { connections } = await control();
    stop = worker();
    await until('connected', async () => (await control()).connections > connections, 95000);
  }
  async function ask(cmd, pattern, thread, ts = stamp(), afterReceipt) {
    const e = { i: 0, id: 'Switch' + ++seq, cmd, ts, thread };
    await control({ events: [e, e] });
    if (afterReceipt) await afterReceipt();
    await until(
      'reply ' + seq,
      async () =>
        (
          await pool.query(
            'select 1 from inbox where id=$1 and receipt_verified and sent is not null',
            ['Ev' + e.id],
          )
        ).rowCount === 1,
    );
    const { posts, count } = await control({ from: seq - 1 });
    assert.equal(count, seq);
    assert.equal(posts[0].channel, 'CLABONLY');
    assert.equal(posts[0].thread_ts, thread ?? ts);
    assert.match(posts[0].text, pattern);
    return ts;
  }
  try {
    await until('fixture', async () =>
      control().then(
        () => true,
        () => false,
      ),
    );
    assert.equal(cmd('status'), 'paused 1');
    await start();
    const base = await ask('업무 등록 가상비교', /신규 → 대기/);
    await ask('승인', /재조회 확인/, base);
    assert.equal((await control()).taskWrites, 1);
    console.log('before guard paused writes 1');
    await stop();
    stop = undefined;
    await pool.query(readFileSync(new URL('./pause.sql', import.meta.url), 'utf8'));
    pool = await lab.restart();
    assert.equal(cmd('status'), 'paused 1');
    await start();
    const task = await ask('업무 등록 가상검사', /신규 → 대기/);
    const note = await ask('회의록 반영해줘', /대기 → 진행/);
    const blocked = /승인 중지/;
    await ask('승인', blocked, task);
    await ask('승인', blocked, note);
    await ask('업무 목록', /가상비교/);
    const delayed = stamp();
    assert.equal(cmd('resume 1'), 'enabled 2');
    assert.equal(cmd('pause 1', 3), 'conflict');
    await ask('승인', blocked, note, delayed);
    const before = await control();
    assert.deepEqual([before.taskWrites, before.writes], [1, 0]);
    await ask('승인', /재조회 확인/, note);
    await ask('승인', /재조회 확인/, note);
    // Simulate a queued retry without changing the receiver's polling interval.
    await pool.query(
      `alter table public.inbox alter column next_try set default now()+interval '1 hour'`,
    );
    await ask('승인', blocked, task, stamp(), async () => {
      await until(
        'queued before pause',
        async () =>
          (
            await pool.query(
              'select 1 from inbox where id=$1 and attempts=0 and reply is null and next_try>now()',
              ['EvSwitch' + seq],
            )
          ).rowCount === 1,
      );
      assert.equal(cmd('pause 2'), 'paused 3');
      assert.equal(cmd('resume 3'), 'enabled 4');
      await pool.query('alter table public.inbox alter column next_try set default now()');
      await pool.query('update inbox set next_try=now() where id=$1', ['EvSwitch' + seq]);
    });
    assert.equal((await control()).taskWrites, 1);
    assert.equal(cmd('pause 4'), 'paused 5');
    await ask('결과', /재조회 확인/, note);
    await ask('승인', blocked, task);
    assert.equal(cmd('resume 5'), 'enabled 6');
    await ask('승인', /재조회 확인/, task);
    await ask('승인', /재조회 확인/, task);
    await until('acks', async () => (await control()).acks === 2 * seq);
    const result = await control();
    assert.deepEqual([result.taskWrites, result.writes], [2, 1]);
    console.log(
      'guarded paused 0 delayed 0 queued 0 fresh 2 duplicates 0 replies',
      seq,
      'acks',
      result.acks,
    );
  } finally {
    try {
      if (stop) await stop();
    } finally {
      await stopFixture();
    }
  }
});
