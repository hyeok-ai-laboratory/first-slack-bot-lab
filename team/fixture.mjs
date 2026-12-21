import { createServer } from 'node:http';
import { WebSocketServer } from 'ws';
import { target, fixtureTarget } from './target.mjs';
const cfg = target(fixtureTarget);
const tasks = new Map();
let taskWrites = 0;
let fault;
function page(id) {
  const parent = { type: 'data_source_id', database_id: cfg.database, data_source_id: cfg.source };
  const other = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
  if (fault === 'database') parent.database_id = other;
  if (fault === 'source' && id === cfg.task) parent.data_source_id = other;
  return {
    object: 'page',
    id,
    archived: false,
    in_trash: false,
    parent: fault === 'missing' && id === cfg.note ? undefined : parent,
  };
}
const members = ['ULABUSER', 'ULAB2', 'ULAB3', 'ULAB4', 'ULAB5', 'ULAB6'];
const channel = 'CLABONLY',
  bot = 'ULABBOT',
  app = 'ALABONLY',
  team = 'TLABONLY';
const text = (plain_text) => [{ type: 'text', plain_text }];
let comparison = '진행',
  comparisonVersion = 1;
let decision = '진행',
  noteVersion = 1,
  status = '대기',
  version = 1,
  confirmed = true,
  writes = 0,
  drop = false,
  shared = false;
const posts = [],
  acks = [];
const sockets = new Set();
let loseAck,
  droppedAcks = 0,
  connections = 0;
const server = createServer(async (req, res) => {
  const url = req.url.split('?')[0];
  let raw = '';
  for await (const chunk of req) raw += chunk;
  const body = raw ? JSON.parse(raw) : {};
  const send = (x) => {
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ ok: true, ...x }));
  };
  if (url === '/graphql') {
    const v = body.variables;
    if (
      req.method !== 'POST' ||
      !body.query?.startsWith('query Progress(') ||
      v?.repo !== 'RepoLab' ||
      v.issueNumber !== 7 ||
      v.prNumber !== 9 ||
      v.item !== 'ItemLab' ||
      fault === 'denied'
    ) {
      res.writeHead(403);
      return res.end();
    }
    const repository = { id: 'RepoLab' };
    const issue = { id: 'IssueLab', number: 7, repository, state: 'OPEN', stateReason: null };
    const pr = {
      id: 'PullLab',
      number: 9,
      repository,
      state: 'MERGED',
      closingIssuesReferences: {
        totalCount: 1,
        pageInfo: { hasNextPage: false },
        nodes: [{ id: issue.id }],
      },
    };
    const item = {
      id: 'ItemLab',
      project: { id: 'BoardLab' },
      isArchived: false,
      content: { id: issue.id },
      status: { optionId: 'opt2' },
    };
    const result = { data: { repo: { ...repository, issue, pr }, item } };
    if (fault === 'partial') result.errors = [{ message: 'fixture' }];
    if (fault === 'foreign') item.project.id = 'Other';
    if (fault === 'changed') pr.state = 'OPEN';
    return send(result);
  }
  if (url === '/auth.test') return send({ team_id: team, user_id: bot });
  if (url === '/apps.connections.open') return send({ url: 'ws://fixture:8080' });
  if (url === '/conversations.info')
    return send({
      channel: {
        id: channel,
        context_team_id: team,
        is_private: true,
        is_member: true,
        is_channel: true,
        is_archived: false,
        is_shared: shared,
        is_ext_shared: false,
        is_org_shared: false,
        is_im: false,
        is_mpim: false,
        is_pending_ext_shared: false,
      },
    });
  if (url === '/conversations.members') return send({ members: [bot, ...members] });
  if (url === '/chat.postMessage') {
    posts.push(body);
    return send({
      channel: fault === 'receipt' ? 'COTHER' : body.channel,
      ts: '1700000001.000001',
    });
  }
  if (url === '/data_sources/' + cfg.source)
    return send({
      id: cfg.source,
      parent: { type: 'database_id', database_id: fault === 'database' ? null : cfg.database },
      properties: { 요청키: { type: 'rich_text' } },
    });
  if (url === '/data_sources/' + cfg.source + '/query') {
    const name = body.filter?.title.equals;
    const results = [...tasks.values()].filter(
      (p) => !name || p.properties.이름.title[0].plain_text === name,
    );
    if (!name && cfg.checkNote) results.push(page(cfg.note), page(cfg.checkNote));
    return send({
      has_more: false,
      results,
    });
  }
  if (
    (url === '/pages' && body.parent?.data_source_id === cfg.source) ||
    (req.method === 'PATCH' && tasks.has(url.slice(7)))
  ) {
    const key = url === '/pages' ? crypto.randomUUID().replaceAll('-', '') : url.slice(7);
    const properties = tasks.get(key)?.properties ?? {
      확정: { checkbox: false },
      결정: { rich_text: [] },
      이름: { title: text(body.properties.이름.title[0].text.content) },
    };
    for (const prop of ['상태', '요청키'])
      properties[prop] = { rich_text: text(body.properties[prop].rich_text[0].text.content) };
    const row = { ...page(key), last_edited_time: String(++taskWrites), properties };
    tasks.set(key, row);
    if (drop) {
      drop = false;
      return res.destroy();
    }
    return send(row);
  }
  if (cfg.checkNote && url === '/pages/' + cfg.checkNote) {
    if (req.method !== 'GET' || fault === 'checkOffline') {
      res.writeHead(503);
      return res.end();
    }
    return send({
      ...page(cfg.checkNote),
      last_edited_time: new Date(1700000000000 + comparisonVersion * 1000).toISOString(),
      properties: {
        확정: { checkbox: comparison !== null },
        결정: { rich_text: text('A → ' + comparison) },
      },
    });
  }
  if (url === '/pages/' + cfg.note && fault === 'offline') {
    res.writeHead(503);
    return res.end();
  }
  if (url === '/pages/' + cfg.note)
    return send({
      ...page(cfg.note),
      last_edited_time: new Date(1700000000000 + noteVersion * 1000).toISOString(),
      properties: { 확정: { checkbox: confirmed }, 결정: { rich_text: text('A → ' + decision) } },
    });
  if (url === '/pages/' + cfg.task) {
    if (req.method === 'PATCH') {
      writes++;
      if (fault === 'afterWrite') fault = 'source';
      status = body.properties.상태.rich_text[0].text.content;
      version++;
      if (drop) {
        drop = false;
        return res.destroy();
      }
    }
    return send({
      ...page(cfg.task),
      last_edited_time: String(version),
      properties: { 제목: { type: 'title', title: text('A') }, 상태: { rich_text: text(status) } },
    });
  }
  if (url === '/control') {
    if (body.reset) {
      if (!confirmed || decision !== '진행') {
        decision = '진행';
        noteVersion++;
      }
      status = '대기';
      version++;
      confirmed = true;
      shared = false;
      fault = undefined;
    }
    if ('comparison' in body) {
      comparison = body.comparison;
      comparisonVersion++;
    }
    if (body.revise) {
      decision = body.revise;
      noteVersion++;
    }
    if ('fault' in body) fault = body.fault;
    if ('confirmed' in body && body.confirmed !== confirmed) {
      confirmed = body.confirmed;
      noteVersion++;
    }
    if ('shared' in body) shared = body.shared;
    if (body.drop) drop = true;
    for (const e of body.events ?? []) {
      const envelope_id = (body.redelivery ? 'Retry' : 'Envelope') + e.id;
      if (body.loseAck) loseAck = envelope_id;
      for (const ws of sockets)
        ws.send(
          JSON.stringify({
            type: 'events_api',
            envelope_id,
            payload: {
              event_id: 'Ev' + e.id,
              type: 'event_callback',
              team_id: team,
              api_app_id: app,
              is_ext_shared_channel: false,
              event: {
                type: 'app_mention',
                channel,
                user: members[e.i] ?? 'UOTHER',
                text: '<@' + bot + '> ' + e.cmd,
                ts: e.ts,
                thread_ts: e.thread,
              },
            },
          }),
        );
    }
    return send({
      writes,
      taskWrites,
      status,
      connected: sockets.size,
      connections,
      droppedAcks,
      lastAck: acks.at(-1),
      acks: acks.length,
      count: posts.length,
      posts: posts.slice(body.from ?? posts.length),
    });
  }
  res.writeHead(404).end();
});
new WebSocketServer({ server }).on('connection', (ws) => {
  connections++;
  sockets.add(ws);
  ws.send(JSON.stringify({ type: 'hello', connection_info: { app_id: app } }));
  ws.on('message', (b) => {
    const { envelope_id } = JSON.parse(b);
    if (loseAck && envelope_id === loseAck) {
      loseAck = undefined;
      droppedAcks++;
      ws.terminate();
      return;
    }
    acks.push(envelope_id);
  });
  ws.on('close', () => sockets.delete(ws));
});
server.listen(8080);
