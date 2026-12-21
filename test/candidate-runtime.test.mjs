import assert from 'node:assert/strict';
import test from 'node:test';
import {
  mkdtempSync,
  rmSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  symlinkSync,
  unlinkSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { clock, sample } from '../experiments/163/sample.mjs';
import { initial } from '../experiments/170/gate.mjs';
import { pin, stamp } from '../experiments/181/binding.mjs';
import { inputs, clear } from '../experiments/196/runtime.mjs';
import { watch } from '../experiments/183/watch.mjs';

function setup(t) {
  const home = mkdtempSync(join(tmpdir(), 'check-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const dir = join(home, 'launch'),
    state = dir + '-state';
  mkdirSync(dir);
  mkdirSync(state);
  const write = (name, text) => writeFileSync(join(dir, name), text);
  const data = sample();
  const raw = JSON.stringify(data);
  const token = pin(
    () => raw,
    () => 'original',
    () => clock,
  );
  const now = () => Date.parse(data.observe) + 1;
  write('pin', token);
  write('credit.json', raw);
  write('team.env', 'original');
  const journal = join(state, 'runtime-state.json');
  writeFileSync(journal, JSON.stringify(initial()));
  const make = () => inputs(dir, stamp(token), now);
  const worker = make(),
    parent = make();
  assert.equal(worker.check(), 'original');
  return {
    dir,
    state,
    now,
    write,
    raw,
    token,
    worker,
    parent,
    make,
    read: () => JSON.parse(readFileSync(journal, 'utf8')),
  };
}
for (const name of ['pin', 'team.env', 'credit.json'])
  test('실행 중 ' + name + ' 변경은 복원해도 다음 요청을 거절한다', (t) => {
    const { worker, make, write, state, token, raw } = setup(t);
    write(name, 'changed');
    assert.throws(worker.check, /Receiver stopped/);
    write(name, { 'team.env': 'original', pin: token, 'credit.json': raw }[name]);
    assert.throws(worker.check);
    assert.throws(make().check);
    assert.equal(clear(state), false);
  });

test('감시기는 입력 디렉터리에 쓰지 않고 변경 후 종료와 회수를 각각 한 번 요청한다', async (t) => {
  const { parent, worker, state, dir, write, now, read } = setup(t);
  let stops = 0,
    pauses = 0;
  const before = read();
  const monitor = watch(
    state,
    before.plan,
    {
      creditDir: dir,
      current: parent.current,
      stop: async () => ++stops === 1,
      pause: async () => ++pauses === 1,
    },
    now,
  );
  assert.equal(monitor.poll(), undefined);
  assert.deepEqual(read(), before);
  write('team.env', 'replacement');
  const done = monitor.poll();
  write('team.env', 'original');
  assert.throws(worker.check);
  assert.equal(await done, true);
  assert.equal(await monitor.poll(), true);
  assert.deepEqual([stops, pauses], [1, 1]);
  assert.equal(read().plan, null);
  assert.throws(worker.check);
});

test('끊어진 중지 표식도 미확인 상태이고 대조값 불일치 시 읽지 않는다', (t) => {
  const { state, worker, dir, now } = setup(t);
  const path = join(state, 'idle-stop');
  symlinkSync('missing', path);
  assert.throws(worker.check);
  unlinkSync(path);
  assert.throws(inputs(dir, 'different', now).check);
});

test('단일 이벤트 거절은 실행을 중단하지 않고 유효한 후속 요청을 받아들인다', (t) => {
  const { worker, now, write } = setup(t);
  const stamp = (ms) => (ms / 1000).toFixed(3) + '000';
  const boundary = stamp(now() - 1);
  for (const value of [null, undefined, 0, 'bad', stamp(now() - 2), boundary, stamp(now() + 1)])
    assert.equal(worker.accepts(value), false);
  assert.equal(worker.accepts(boundary.slice(0, -1) + '1'), true);
  assert.equal(worker.accepts(stamp(now())), true);
  write('team.env', 'new');
  assert.throws(() => worker.accepts(stamp(now())), /Receiver stopped/);
});

test('수신함 처리에서 예약 시각을 덮어쓰거나 사용자 입력에 서버 시각을 대신 쓰지 않는다', async (t) => {
  const { eventTime } = await import('../experiments/170/gate.mjs');
  const { worker, now } = setup(t);
  const received = new Date(now());
  const record = { received, id: 'due:1', intent: 'notify', command: { due: now() - 3000 } };
  assert.equal(worker.accepts(eventTime(record)), false);
  assert.equal(worker.accepts(eventTime({ ...record, command: { due: now() } })), true);
  assert.equal(worker.accepts(eventTime({ ...record, intent: 'approve' })), false);
  assert.equal(worker.accepts(eventTime({ ...record, id: 'urgent:1', intent: 'urgent' })), true);
});
