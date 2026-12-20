import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
async function control(data = {}) {
  return (
    await fetch('http://fixture:8080/control', { method: 'POST', body: JSON.stringify(data) })
  ).json();
}
let seq = Date.now();
const stamp = () => (Date.now() / 1000).toFixed(3) + String(++seq % 1000).padStart(3, '0');
async function wait(from, check) {
  for (let n = 0; n < 160; n++) {
    const result = await control({ from });
    if (check(result)) return result;
    await sleep(250);
  }
  throw Error('Missing expected response');
}
const init = await wait(0, (r) => r.connected === 1);
const start = init.count;
async function send(cmd, i = 0) {
  const e = { cmd, i, ts: stamp(), id: seq };
  await control({ events: [e, e] });
  const match = (p) => p.thread_ts === e.ts;
  const r = await wait(start, (r) => r.posts.some(match));
  const replies = r.posts.filter(match);
  assert.equal(replies.length, 1);
  return replies[0].text;
}
const requests = await Promise.all(
  Array.from({ length: 6 }, (_, i) => send('내일 오후 3시 회의' + i + ' 등록해줘', i)),
);
const ids = requests.map((r) => Number(r.match(/#(\d+)/)?.[1]));
assert.equal(new Set(ids).size, 6);
assert(ids.every(Number.isInteger));
assert.match(await send('내일 일정 알려줘'), /회의5/);
assert.match(await send('일정 #' + ids[0] + ' 취소', 1), /본인의/);
assert.match(await send('일정 #' + ids[0] + ' 내일 오후 4시로 변경'), /16:00/);
for (const [i, id] of ids.entries())
  assert.match(await send('일정 #' + id + ' 취소', i), /취소했습니다/);
const daily = await send('매일 오전 9시 물 마시기 알림줘');
assert.match(daily, /매일/);
assert.match(await send('알림 ' + daily.match(/#\d+/)[0] + ' 취소'), /취소했습니다/);
assert.match(await send('3초 뒤 채널에 배포 확인 알림줘'), /채널/);
assert.match(await send('3초 뒤 물 마시기 알림줘'), /DM/);
const alerts = (r) => r.posts.filter((p) => !p.thread_ts);
await wait(start, (r) => alerts(r).length >= 2);
await sleep(1000);
const result = await control({ from: start });
const due = alerts(result);
assert.equal(due.length, 2);
assert(due.some((p) => p.channel === 'ULABUSER' && p.text.includes('물 마시기')));
assert(due.some((p) => p.channel === 'CLABONLY' && p.text.includes('배포 확인')));
assert.equal(result.writes, init.writes);
console.log(
  '6 schedules, owner guard, move, cancel, daily, DM and channel fired once, duplicate events OK',
);
