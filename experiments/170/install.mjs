import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { initial } from './gate.mjs';

function once(code, marker, value) {
  assert.equal(code.split(marker).length, 2, 'unexpected receiver copy');
  return code.replace(marker, () => value);
}
export function install(home) {
  const team = home + '/team/';
  const read = (name) => readFileSync(team + name, 'utf8');
  let api = read('api.mjs');
  assert.match(api, /const mock = true;/);
  assert.match(api, /http:\/\/127\.0\.0\.1:\d+\//);
  const mod = JSON.stringify(pathToFileURL(resolve('experiments/170/gate.mjs')).href);
  const head = `import {receiver,eventTime} from ${mod};
import {existsSync,renameSync} from 'node:fs';
export function injectLoss(point){
 const path='lose-'+point;
 if(existsSync(path))renameSync(path,'credit.json');
}
import {AsyncLocalStorage} from 'node:async_hooks';
export {eventTime};
export const runtime=receiver(process.cwd());
export const admission=new AsyncLocalStorage();
function enabled(){
 const epoch=admission.getStore();
 return !!epoch && !!runtime(undefined,epoch);
}
`;
  api = once(
    api,
    '  const response = await fetch(url,',
    `
  const route=new URL(url).pathname;
  if ((route==='/chat.postMessage'||method==='PATCH'||(method==='POST'&&route==='/pages'))&&!enabled())
    throw Error('Runtime paused');
  const response = await fetch(url,`,
  );
  api = once(
    api,
    "  await claim('writing');",
    "  injectLoss('write');\n  if(!enabled())return false;\n  await claim('writing');",
  );
  let approval = read('approval.mjs');
  approval = once(
    approval,
    '    const check = member(e.actor);',
    `
    const epoch=runtime(eventTime(e));
    if(!epoch)return await suppress(db,e);
    const check = member(e.actor);`,
  );
  approval = once(
    approval,
    '    return await run(db, e);',
    '    return await admission.run(epoch,()=>run(db,e));',
  );
  approval = once(
    approval,
    '    const claimed = await db.query(',
    `
    injectLoss('post');
    if(!runtime(eventTime(e),admission.getStore()))return await suppress(db,e);
    const claimed = await db.query(`,
  );
  writeFileSync(home + '/runtime-state.json', JSON.stringify(initial()), {
    flag: 'wx',
    mode: 0o600,
  });
  writeFileSync(team + 'api.mjs', head + api);
  writeFileSync(
    team + 'approval.mjs',
    "import {runtime,admission,injectLoss,eventTime} from './api.mjs';\n" + approval,
  );
}
