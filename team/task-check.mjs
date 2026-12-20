import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
async function control(data = {}) {
  return (
    await fetch('http://fixture:8080/control', { method: 'POST', body: JSON.stringify(data) })
  ).json();
}
const start = await control();
assert.equal(start.connected, 1);
let seq = Date.now();
const name = '점검 ' + seq;
async function ask(cmd, pattern, thread, i = 0, drop = false) {
  const from = (await control()).count;
  const ts = (Date.now() / 1000).toFixed(3) + String(++seq % 1000).padStart(3, '0');
  const e = { cmd, i, ts, id: seq, thread };
  await control({ events: [e, e], drop });
  for (let n = 0; n < 150; n++) {
    await sleep(200);
    const replies = (await control({ from })).posts.filter((p) => p.thread_ts === (thread ?? ts));
    if (replies.length) {
      assert.equal(replies.length, 1);
      assert.match(replies[0].text, pattern);
      return ts;
    }
  }
  throw Error('Missing reply to ' + cmd);
}
const roots = await Promise.all(
  Array.from({ length: 6 }, (_, i) => ask('업무 등록 ' + name + i, /신규 → 대기/, undefined, i)),
);
await ask('승인', /요청자만/, roots[0], 1);
await ask('반려', /변경 없이/, roots[1], 1);
await ask('승인', /종료된/, roots[1], 1);
await control({ fault: 'database' });
await ask('승인', /미확인/, roots[2], 2);
await control({ fault: null });
assert.equal((await control()).taskWrites, start.taskWrites);
await ask('승인', /재조회 확인/, roots[0], 0, true);
await ask('승인', /재조회 확인/, roots[0]);
await ask('업무 등록 ' + name + 0, /같은 이름/);
const old = await ask('업무 ' + name + '0 완료로 변경해줘', /대기 → 완료/);
const change = await ask('업무 ' + name + '0 진행으로 변경해줘', /대기 → 진행/);
await ask('승인', /재조회 확인.*진행/, change, 0, true);
await ask('승인', /중단/, old);
await ask('결과', /재조회 확인.*진행/, change);
await ask('업무 조회 ' + name + 0, /진행/);
await ask('업무 목록', /진행/);
assert.equal((await control()).taskWrites, start.taskWrites + 2);
console.log(
  '6 task requests, ownership, reject, duplicate, stale, lost POST and PATCH, read-back OK',
);
