import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';

export const closeClaim =
  'update inbox set sending=null,suppressed_at=now() where id=$1 and scope=$2 and sending=$3::timestamptz and sent is null and not receipt_verified and response_ts is null and suppressed_at is null and not legacy_hold returning id';
function once(source, anchor, patch) {
  assert.equal(source.split(anchor).length, 2, 'unexpected mock receiver');
  return source.replace(anchor, () => patch);
}
export function adapt(api, approval, known) {
  assert.match(api, /const mock = true;/);
  assert.match(api, /http:\/\/127\.0\.0\.1:\d+\//);
  const gate = "if (purpose!=='read'&&!enabled())";
  api = once(
    api,
    gate,
    `const route=new URL(url).pathname;
    if(route==='/chat.postMessage')injectLoss('late-post');
    if(method==='PATCH'||(method==='POST'&&route==='/pages'))injectLoss('late-write');
    ${gate}`,
  );
  if (!known) return { api, approval };
  api =
    `const stopped=Symbol('before fetch');
export const notStarted=error=>error===stopped;
` + once(api, "throw Error('Runtime paused');", 'throw stopped;');
  const marker = '    // The caller must read back the result without repeating the mutation.';
  api = once(
    api,
    '  } catch {\n' + marker,
    `  } catch(error) {
    if(notStarted(error)){
      await claim('stale');
      return false;
    }
` + marker,
  );
  approval = "import {notStarted} from './api.mjs';\n" + approval;
  const end = 'received<=statement_timestamp()))`';
  approval = once(
    approval,
    end,
    'received<=statement_timestamp())) returning sending::text as claim_time`',
  );
  approval = once(
    approval,
    "const { ts, channel } = await slack('chat.postMessage', {",
    "let sent; try { sent=await slack('chat.postMessage', {",
  );
  const tail = '      unfurl_media: false,\n    });';
  approval = once(
    approval,
    tail,
    tail +
      `
    }catch(error){
      if(!notStarted(error))throw error;
      const closed=await db.query(
        ${JSON.stringify(closeClaim)},
        [id,cfg.scope,claimed.rows[0].claim_time]);
      if(closed.rowCount!==1)throw Error('Claim changed');
      return false;
    }
    const {ts,channel}=sent;`,
  );
  return { api, approval };
}
export function install(home, known) {
  const read = (file) => readFileSync(home + '/team/' + file + '.mjs', 'utf8');
  const result = adapt(read('api'), read('approval'), known);
  for (const [name, code] of Object.entries(result))
    writeFileSync(home + '/team/' + name + '.mjs', code);
}
export function inject(server) {
  return once(
    server,
    'posts.push(body);',
    "posts.push(body); if(fault==='lost')return res.destroy();",
  );
}
