import { track } from '../experiments/236/drain.mjs';
import test from 'node:test';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import pg from 'pg';
import { cluster, available } from '../experiments/8/cluster.mjs';
import { empty } from '../experiments/206/cursor.mjs';
import { change, prepare } from '../experiments/216/fixture.mjs';
import { schema, restricted, issue, supervisor } from '../experiments/219/control.mjs';
const port = 31007;
function scenario(label, work) {
  test(label, { skip: !available }, () =>
    cluster(async (lab) => {
      const { home, pool } = lab;
      await pool.query(schema());
      const db = new pg.Pool(await restricted(lab));
      const close = track(db);
      const create = async (name) => {
        const dir = join(home, name);
        const f = prepare(dir, port);
        assert.equal(await issue(pool, dir, port, f.expected), true);
        return { ...f, dir };
      };
      try {
        await work({ db, pool, create });
      } finally {
        await close();
      }
    }, empty),
  );
}
scenario('묵은 감시기의 중단 요청이 새 허용을 취소하지 않는다', async ({ db, create }) => {
  const a = await create('first');
  let sent = 0;
  const send = async () => {
    sent++;
    return new Response('ok');
  };
  const old = supervisor(db, a.dir, port, a.expected, send);
  assert.equal(await old.current(), true);
  const b = await create('second');
  const fresh = supervisor(db, b.dir, port, b.expected, send);
  change(a.dir, 'target');
  assert.equal(await old.request({ page_size: 20 }), null);
  assert.equal(sent, 0);
  assert.equal(await fresh.request({ page_size: 20 }), 'ok');
  assert.equal(sent, 1);
});
scenario(
  '같은 요청 도중의 월 상한 초과는 응답과 재시작 시의 이전 허용을 함께 차단한다',
  async ({ db, pool, create }) => {
    const a = await create('first');
    const run = supervisor(db, a.dir, port, a.expected, async () => {
      change(a.dir, 'cap');
      return new Response('ok');
    });
    assert.equal(await run.request({ page_size: 20 }), null);
    assert.equal((await pool.query('select lab217.valid() as ok')).rows[0].ok, false);
    a.restore();
    const second = supervisor(db, a.dir, port, a.expected);
    assert.equal(await second.current(), false);
  },
);
scenario('감시기는 허용 발급이나 전체 자료 조회, 무조건 중단을 수행할 수 없다', async ({ db }) => {
  for (const q of [
    "select lab217.arm('a',now())",
    'select lab217.stop()',
    'select * from lab217.slot',
    'select * from lab16.citable',
    "select * from lab50.answer('e','c','t','u')",
  ]) {
    await assert.rejects(db.query(q), { code: '42501' });
  }
});
scenario('DB 확인 중 단절되면 재접속 후 중단만 재시도한다', async ({ db, create, pool }) => {
  const a = await create('first');
  let offline = true,
    sent = 0;
  const wrapper = {
    query(...args) {
      if (offline) throw Error('unavailable');
      return db.query(...args);
    },
  };
  const run = supervisor(wrapper, a.dir, port, a.expected, async () => {
    sent++;
    return new Response('unexpected');
  });
  assert.equal(await run.request({ page_size: 20 }), null);
  offline = false;
  assert.equal(await run.request({ page_size: 20 }), null);
  assert.equal(sent, 0);
  assert.equal((await pool.query('select lab217.valid() as ok')).rows[0].ok, false);
});
scenario(
  '감시기 연결 중단 시 대상 자료가 정상이어도 추가 요청을 멈춘다',
  async ({ db, create, pool }) => {
    const a = await create('first');
    let sent = 0;
    const run = supervisor(db, a.dir, port, a.expected, async () => {
      sent++;
      return new Response('ok');
    });
    assert.equal(await run.current(), true);
    await run.cancel();
    assert.equal(await run.request({ page_size: 20 }), null);
    assert.equal(sent, 0);
    assert.equal((await pool.query('select lab217.valid() as ok')).rows[0].ok, false);
  },
);
