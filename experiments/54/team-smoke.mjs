// Default: #53. Use single or paired with #109 in a disposable merge tree.
import assert from 'node:assert/strict';
import { fixtures } from '../10/mention.mjs';
import { refresh } from '../18/setup.mjs';
import { pages as originalPages, index } from '../48/sample.mjs';
import { agreement, link } from '../106/pair.mjs';
import { isolated, ask } from '../50/search.mjs';
import { edited, install } from './setup.mjs';
import { reader } from './smoke.mjs';

const style = process.argv[2] ?? 'legacy';
assert(['legacy', 'single', 'paired'].includes(style));
const paired = style === 'paired';
const lookup = process.argv[3] === 'lookup';
const pages = paired ? [originalPages[0], agreement] : originalPages;
const withdrawn = [{ ...pages[0], revision: 3, confirmed: false }, pages[1]];
const other = 'ffffffffffff4fff8fffffffffffffff';
const otherTime = '2030-01-02T00:00:00.000Z';
const vectors = paired
  ? [...index, { ...agreement, scope: 'lab', embedding: [0.05, 0.95] }]
  : index;
process.env.LAB_MOCK = '1';
if (paired) {
  const { fixtureTarget } = await import('../../team/target.mjs');
  fixtureTarget.NOTION_CHECK_NOTE = other;
}
const api = await import('../../team/api.mjs');
const { parse } = await import('../../team/policy.mjs');
const { processEvent, respond } = await import('../../team/approval.mjs');
const {
  channel,
  events: [root, why],
} = fixtures();
const posts = [];
const rich = (plain_text) => [{ type: 'text', plain_text }];
const original = globalThis.fetch;
globalThis.fetch = async (url, options) => {
  const endpoint = new URL(url);
  assert.equal(endpoint.origin, 'http://fixture:8080');
  const ok = (data) => Response.json({ ok: true, ...data });
  const cfg = api.cfg;
  switch (endpoint.pathname) {
    case '/auth.test':
      return ok({ team_id: root.team_id, user_id: 'ULABBOT' });
    case '/conversations.info':
      return ok({ channel });
    case '/conversations.members':
      return ok({ members: [cfg.bot, root.event.user] });
    case '/chat.postMessage': {
      const body = JSON.parse(options.body);
      assert.equal(body.channel, channel.id);
      assert.equal(body.thread_ts, root.event.ts);
      posts.push(body.text);
      return ok({ channel: channel.id, ts: '1700000000.000002' });
    }
  }
  assert.equal(options.method, 'GET');
  const check = paired && endpoint.pathname === '/pages/' + other;
  const note = check || endpoint.pathname === '/pages/' + cfg.note;
  if (!note) assert.equal(endpoint.pathname, '/pages/' + cfg.task);
  return ok({
    object: 'page',
    id: check ? other : note ? cfg.note : cfg.task,
    archived: false,
    in_trash: false,
    last_edited_time: check ? otherTime : edited,
    parent: { type: 'data_source_id', database_id: cfg.database, data_source_id: cfg.source },
    properties: note
      ? { 확정: { checkbox: true }, 결정: { rich_text: rich(pages[0].decision) } }
      : { 제목: { type: 'title', title: rich('A') }, 상태: { rich_text: rich('대기') } },
  });
};

try {
  await isolated(async (lab) => {
    const { pool, config } = lab;
    Object.assign(api.pool.options, config);
    try {
      if (paired) {
        await link(pool);
        assert.equal(await refresh(pool, pages), 'ready');
      }
      await api.init();
      const { scope, note } = api.cfg;
      async function receive(body) {
        const e = parse(body, { ...api.cfg, app: root.api_app_id });
        assert(e);
        await pool.query(
          lookup
            ? 'insert into inbox(id,scope,thread,actor,intent,event_ts,command) values($1,$2,$3,$4,$5,$6,$7)'
            : 'insert into inbox(id,scope,thread,actor,intent,event_ts) values($1,$2,$3,$4,$5,$6)',
          [e.id, scope, e.thread, e.actor, e.intent, e.ts, ...(lookup ? [e.command] : [])],
        );
        assert(await processEvent(e.id));
        return e;
      }
      const proposal = await receive(
        lookup ? { ...root, event: { ...root.event, text: '<@ULABBOT> 회의록 근거 A' } } : root,
      );
      assert(await respond(proposal.id));
      async function bindSource() {
        await install(pool, scope, note);
        await pool.query(
          'update lab54.binding set style=$1,other_note=$2,other_edited=$3,other_revision=$4',
          [
            style,
            paired ? other : null,
            paired ? otherTime : null,
            paired ? agreement.revision : null,
          ],
        );
      }
      if (lookup && process.argv[4] === 'bind') {
        await bindSource();
        const { verifyBinding } = await import('../154/check.mjs');
        await verifyBinding({ lab, receive, why, respond, posts, style, pages, vectors });
        return;
      }
      await pool.query(
        "insert into lab50.root(channel,thread,actor,source,revision,quote) values($1,$2,$3,'A',2,$4)",
        [channel.id, proposal.thread, proposal.actor, pages[0].decision],
      );
      async function question(event) {
        const { thread, actor } = await receive({ ...why, event_id: event });
        assert(
          await ask(lab, { event, thread, actor, channel: channel.id }, [1, 0], () => vectors),
        );
      }
      // A second collection invalidates the search ticket even with identical pages.
      await question('EvControl');
      assert.equal(await refresh(pool, pages), 'ready');
      assert(await respond('EvControl'));
      assert.equal(posts.length, 2);
      await bindSource();
      if (paired) assert(posts[1].includes(other) && posts[1].includes(otherTime));
      if (lookup) {
        const { checkLookup } = await import('../150/check.mjs');
        await checkLookup({ lab, question, respond, posts, pages, withdrawn, style });
        return;
      }
      for (const id of ['EvNow', 'EvOld', 'EvLate']) await question(id);
      const read = await reader(lab);
      const batch = read();
      assert.deepEqual(batch, [{ id: 'EvLate' }, { id: 'EvNow' }, { id: 'EvOld' }]);
      const replies = await Promise.all(Array.from({ length: 6 }, () => respond(batch[1].id)));
      assert.equal(replies.filter(Boolean).length, 1);
      assert.equal(posts.length, 3);
      assert.equal(posts[2], posts[1]);
      assert.match(posts[2], /“A → 진행”/);
      assert.equal(await refresh(pool, pages), 'ready');
      assert.equal(await respond(batch[2].id), false);
      await question('EvWithdrawn');
      await question('EvClosing');
      const fresh = read();
      assert.deepEqual(fresh, [{ id: 'EvClosing' }, { id: 'EvWithdrawn' }]);
      assert.equal(await refresh(pool, withdrawn), 'ready');
      for (const { id } of [batch[0], fresh[1]]) assert.equal(await respond(id), false);
      const reject = await receive({
        ...why,
        event_id: 'EvReject',
        event: { ...why.event, ts: '1700000002.000003', text: '<@ULABBOT> 반려' },
      });
      assert(await respond(reject.id));
      assert.match(posts.at(-1), /반려했습니다/);
      assert.equal(await respond(fresh[0].id), false);
      assert.equal(posts.length, 4);
      assert.equal(
        (
          await pool.query(
            "select id from inbox where suppressed_at is not null and id='EvClosing'",
          )
        ).rowCount,
        1,
      );
      assert.equal(
        (
          await pool.query(
            'select id from inbox where sent is null and sending is null and response_ts is null and suppressed_at is null',
          )
        ).rowCount,
        3,
      );
      console.log(
        style,
        'recollected control posts 1, guarded 0, valid 1/6, withdrawn 0, closed 0, unclaimed 3',
      );
      if (process.argv[3] === 'retire') {
        assert.equal(style, 'paired');
        const { verifyRetirement } = await import('../114/check.mjs');
        await verifyRetirement(lab);
        assert.equal(posts.length, 4);
      }
    } finally {
      await api.pool.end();
    }
  });
} finally {
  globalThis.fetch = original;
}
