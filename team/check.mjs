import { setTimeout as sleep } from 'node:timers/promises';
import assert from 'node:assert/strict';
const control = async (data) =>
  (
    await fetch('http://fixture:8080/control', { method: 'POST', body: JSON.stringify(data) })
  ).json();
async function wait(test, from) {
  for (let i = 0; i < 300; i++) {
    const r = await control({ from });
    if (test(r)) return r;
    await sleep(200);
  }
  throw Error('Timeout: ' + JSON.stringify(await control({ from })));
}
const rounds = Number(process.argv[2]);
assert([1, 60].includes(rounds));
const initial = await wait((r) => r.connected === 1);
let count = initial.count;
let id = Date.now();
const stamp = () => String(++id).slice(0, 10) + '.' + String(id).slice(-6);
const event = (i, cmd, thread) => ({ i, ts: stamp(), id, cmd, thread });
const batch = (cmd, roots) => Array.from({ length: 6 }, (_, i) => event(i, cmd, roots?.[i].ts));
async function send(events, extra = {}) {
  const from = count;
  const sent = await control({ from, ...extra, events: [...events, ...events] });
  count += events.length;
  const r = await wait((x) => x.count >= count && x.acks >= sent.acks + 2 * events.length, from);
  assert.equal(r.count, count);
  for (const e of events)
    assert.equal(
      r.posts.filter((p) => p.channel === 'CLABONLY' && p.thread_ts === (e.thread ?? e.ts)).length,
      1,
    );
  return r;
}
const start = performance.now();
let applied;
for (let n = 0; n < rounds; n++) {
  await sleep(Math.max(0, start + 10000 * n - performance.now()));
  const roots = batch('회의록 반영해줘');
  const preview = await send(roots, { reset: true });
  assert(preview.posts.every((p) => p.text.includes('대기 → 진행') && p.text.includes('A → 진행')));
  const approve = await send(batch('승인', roots), { drop: true });
  assert.equal(approve.writes, initial.writes + n + 1);
  assert.equal(approve.status, '진행');
  assert.equal(approve.posts.filter((p) => p.text.includes('재조회 확인')).length, 1);
  assert.equal(approve.posts.filter((p) => p.text.includes('중단')).length, 5);
  applied = roots.find(
    (root) => root.ts === approve.posts.find((p) => p.text.includes('재조회 확인')).thread_ts,
  );
  const again = await send(batch('승인', roots));
  assert.equal(again.writes, approve.writes);
  assert.equal(again.posts.filter((p) => p.text.includes('재조회 확인')).length, 1);
  console.log(
    JSON.stringify({
      round: n + 1,
      seconds: (performance.now() - start) / 1000,
      posts: again.count - initial.count,
      writes: again.writes - initial.writes,
      acks: again.acks - initial.acks,
    }),
  );
}
if (rounds === 60) await sleep(Math.max(0, start + 600000 - performance.now()));
const final = await control({});
assert.equal(final.count, count);
assert.equal(final.writes, initial.writes + rounds);
console.log('duration ms', Math.round(performance.now() - start));
if (rounds === 1) {
  const reply = async (root, cmd, i, text, opts = {}) => {
    const r = await send([event(i, cmd, root.ts)], opts);
    assert(r.posts[0].text.includes(text));
    assert.equal(r.writes, final.writes);
  };
  await reply(applied, '그 이유는?', applied.i, '확정 회의록');
  const unchanged = batch('회의록 반영해줘');
  const checked = await send(unchanged);
  assert(
    checked.posts.every(
      (p) =>
        p.text.includes('변경 없음') &&
        p.text.includes('A → 진행') &&
        !p.text.includes('승인 또는 반려'),
    ),
  );
  await reply(unchanged[1], '그 이유는?', 1, '확정 회의록');
  await reply(unchanged[1], '승인', 1, '변경 없음');
  await reply(unchanged[1], '그 이유는?', 1, '중단', { confirmed: false });
  console.log('unchanged across six threads, evidence after approval, withdrawal OK');
  const [a, b, c] = batch('회의록 반영해줘');
  await send([a, b, c], { reset: true });
  await reply(a, '승인', 1, '요청자만');
  await reply(a, '그 이유는?', 0, '확정 회의록');
  await reply(a, '반려', 0, '반려했습니다');
  await reply(a, '승인', 0, '종료');
  await reply(b, '승인', 1, '중단', { confirmed: false });
  await reply(c, '승인', 2, '중단', { reset: true });
  console.log('ownership, evidence, reject, withdrawal, drift OK');

  for (const fault of ['database', 'source', 'missing']) {
    const blocked = event(0, '회의록 반영해줘');
    const preview = await send([blocked], { reset: true, fault });
    assert(!preview.posts[0].text.includes('A → 진행'));
    await reply(blocked, '승인', 0, '제안이 없습니다');
    const moved = event(0, '회의록 반영해줘');
    assert((await send([moved], { reset: true })).posts[0].text.includes('A → 진행'));
    await reply(moved, '승인', 0, '중단', { fault });
    await reply(moved, '승인', 0, '종료', { fault: null });
  }
  const uncertain = event(0, '회의록 반영해줘');
  await send([uncertain], { reset: true });
  for (const [cmd, opts] of [
    ['승인', { fault: 'afterWrite', drop: true }],
    ['승인', {}],
    ['결과', {}],
    ['그 이유는?', {}],
  ]) {
    const r = await send([event(0, cmd, uncertain.ts)], opts);
    assert.equal(r.writes, final.writes + 1);
    assert(r.posts[0].text.includes('미확인'));
    assert(!r.posts[0].text.includes('A → 진행'));
  }
  const restored = await send([event(0, '결과', uncertain.ts)], { fault: null });
  assert.equal(restored.writes, final.writes + 1);
  assert(restored.posts[0].text.includes('재조회 확인'));
  console.log('scope failures: 6 blocked, ambiguous write: 1, retries: 0, readback OK');

  const newRequest = () => event(0, '회의록 반영해줘');
  const delayed = newRequest(),
    first = newRequest(),
    copy = newRequest();
  const heldWrites = restored.writes;
  const unchangedWrites = async (e, expected, options = {}) => {
    const r = await send([e], options);
    assert.equal(r.writes, heldWrites);
    assert(r.posts[0].text.includes(expected));
  };
  await unchangedWrites(first, '대기 → 진행', { reset: true });
  await unchangedWrites(copy, '대기 → 진행');
  await unchangedWrites(event(1, '보류', first.ts), '요청자만');
  await unchangedWrites(event(0, '보류', first.ts), '보류했습니다');
  await unchangedWrites(event(0, '승인', first.ts), '종료');
  await unchangedWrites(event(0, '승인', copy.ts), '종료');
  await unchangedWrites(delayed, '이전 요청');
  const next = newRequest();
  await unchangedWrites(next, '대기 → 진행');
  await unchangedWrites(event(0, '수정 요청', next.ts), '수정 요청을 기록');
  await unchangedWrites(event(0, '승인', next.ts), '종료');
  await unchangedWrites(newRequest(), '변경된 확정 결정');
  await unchangedWrites(newRequest(), '변경된 확정 결정', { revise: '진행' });
  await unchangedWrites(newRequest(), '미확인', { revise: '완료', confirmed: false });
  await unchangedWrites(newRequest(), '미확인', { confirmed: true, fault: 'source' });
  const revised = newRequest();
  await unchangedWrites(revised, '대기 → 완료', { fault: null });
  await unchangedWrites(event(0, '승인', next.ts), '종료');
  for (const cmd of ['승인', '승인', '결과']) {
    const result = await send([event(0, cmd, revised.ts)]);
    assert.equal(result.writes, heldWrites + 1);
    assert.equal(result.status, '완료');
    assert(result.posts[0].text.includes('재조회 확인'));
  }
  console.log('hold, edit, delayed request, withdrawal, scope, fresh approval OK; writes 1');

  const connectionRoot = newRequest();
  const before = await send([connectionRoot], { reset: true });
  assert(before.posts[0].text.includes('대기 → 진행'));
  const approval = event(0, '승인', connectionRoot.ts);
  await control({ events: [approval], loseAck: true });
  const reconnected = await wait(
    (r) =>
      r.droppedAcks === before.droppedAcks + 1 &&
      r.connections > before.connections &&
      r.connected === 1 &&
      r.count >= before.count + 1,
    before.count,
  );
  assert.equal(reconnected.acks, before.acks);
  assert.equal(reconnected.writes, before.writes + 1);
  assert.equal(reconnected.count, before.count + 1);
  assert.equal(reconnected.posts[0].channel, 'CLABONLY');
  assert.equal(reconnected.posts[0].thread_ts, connectionRoot.ts);
  assert(reconnected.posts[0].text.includes('재조회 확인'));
  count = reconnected.count;
  await control({ events: [approval], redelivery: true });
  const retried = await wait((r) => r.lastAck === 'Retry' + approval.id, count);
  assert.equal(retried.acks, before.acks + 1);
  assert.equal(retried.count, count);
  // The fresh event travels through the worker behind the replayed envelope.
  const lookup = await send([event(0, '결과', connectionRoot.ts)]);
  assert.equal(lookup.writes, before.writes + 1);
  assert.equal(lookup.status, '진행');
  assert(lookup.posts[0].text.includes('재조회 확인'));
  console.log(
    'socket ACK dropped 1, reconnected, replay acknowledged, approval replies 1, writes 1, readback OK',
  );
}
