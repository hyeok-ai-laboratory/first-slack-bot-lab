import assert from 'node:assert/strict';
import { writeFileSync, readFileSync, renameSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { plan } from '../170/check.mjs';
import { until } from '../74/events.mjs';

function once(s, a, b) {
  assert.equal(s.split(a).length, 2, 'unexpected mock route');
  return s.replace(a, () => b);
}
export function prefix(home) {
  const dir = home + '/team/';
  let api = readFileSync(dir + 'api.mjs', 'utf8');
  assert.match(api, /const mock = true;/);
  assert.match(api, /const base = mock \? 'http:\/\/127\.0\.0\.1:\d+\/'/);
  api = once(api, 'base + method + (get', "base + 'api/' + method + (get");
  api = once(
    api,
    "mock ? base : 'https://api.notion.com/v1/'",
    "mock ? base+'v1/' : 'https://api.notion.com/v1/'",
  );
  // The fault matches the actual outgoing path, independently of the gate.
  api = once(
    api,
    "if(route==='/chat.postMessage')injectLoss('late-post');",
    "if(route==='/api/chat.postMessage')injectLoss('late-post');",
  );
  api = once(
    api,
    "if(method==='PATCH'||(method==='POST'&&route==='/pages'))injectLoss('late-write');",
    "if(method==='PATCH'||(method==='POST'&&route==='/v1/pages'))injectLoss('late-write');",
  );
  const server = once(
    readFileSync(dir + 'fixture.mjs', 'utf8'),
    "const url = req.url.split('?')[0];",
    "const url = req.url.split('?')[0].replace(/^\\/(api|v1)\\//,'/');",
  );
  writeFileSync(dir + 'api.mjs', api);
  writeFileSync(dir + 'fixture.mjs', server);
}

export async function baseline({ home, control, pool, send, receipt }) {
  function renew() {
    const file = home + '/credit.json';
    writeFileSync(file + '.tmp', JSON.stringify(plan(Date.now())));
    renameSync(file + '.tmp', file);
  }
  assert.equal((await pool.query('select switch_approvals(1,false) as s')).rows[0].s, 'enabled 2');
  renew();
  const root = await send('업무 등록 가상점검');
  await receipt(root);
  writeFileSync(home + '/lose-late-write', '{}');
  const approval = await send('승인', root);
  await until(
    'blocked reply after request',
    async () =>
      (
        await pool.query('select 1 from inbox where event_ts=$1 and suppressed_at is not null', [
          approval,
        ])
      ).rowCount === 1,
  );
  assert.equal((await control()).taskWrites, 1);
  assert.equal(JSON.parse(readFileSync(home + '/runtime-state.json', 'utf8')).plan, null);
  await delay(25);
  renew();
  writeFileSync(home + '/lose-late-post', '{}');
  await receipt(await send('회의록 근거 A'));
  assert.equal(readFileSync(home + '/credit.json', 'utf8'), '{}');
  const r = await control({ from: 0 });
  assert.deepEqual([r.acks, r.count, r.taskWrites, r.writes], [6, 2, 1, 0]);
  assert(r.posts.every((p) => p.channel === 'CLABONLY'));
  console.log('old check with prefixes: 1 task write and 1 post after simulated loss');
}
