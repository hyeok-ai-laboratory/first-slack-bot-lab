import { createServer } from 'node:http';
import { WebSocketServer } from 'ws';
const members = ['ULABUSER', 'ULAB2', 'ULAB3', 'ULAB4', 'ULAB5', 'ULAB6'];
const channel = 'CLABONLY',
  bot = 'ULABBOT',
  app = 'ALABONLY',
  team = 'TLABONLY';
const text = (plain_text) => [{ type: 'text', plain_text }];
let status = '대기',
  version = 1,
  confirmed = true,
  writes = 0,
  drop = false,
  shared = false;
const posts = [],
  acks = [];
const sockets = new Set();
const server = createServer(async (req, res) => {
  const url = req.url.split('?')[0];
  let raw = '';
  for await (const chunk of req) raw += chunk;
  const body = raw ? JSON.parse(raw) : {};
  const send = (x) => {
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ ok: true, ...x }));
  };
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
    return send({ ts: '1700000001.000001' });
  }
  if (url === '/pages/note')
    return send({
      object: 'page',
      id: 'note',
      last_edited_time: '1',
      properties: { 확정: { checkbox: confirmed }, 결정: { rich_text: text('A → 진행') } },
    });
  if (url === '/pages/task') {
    if (req.method === 'PATCH') {
      writes++;
      status = body.properties.상태.rich_text[0].text.content;
      version++;
      if (drop) {
        drop = false;
        return res.destroy();
      }
    }
    return send({
      object: 'page',
      id: 'task',
      last_edited_time: String(version),
      properties: { 제목: { type: 'title', title: text('A') }, 상태: { rich_text: text(status) } },
    });
  }
  if (url === '/control') {
    if (body.reset) {
      status = '대기';
      version++;
      confirmed = true;
      shared = false;
    }
    if ('confirmed' in body) confirmed = body.confirmed;
    if ('shared' in body) shared = body.shared;
    if (body.drop) drop = true;
    for (const e of body.events ?? []) {
      const envelope_id = 'Envelope' + e.id;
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
      status,
      connected: sockets.size,
      acks: acks.length,
      count: posts.length,
      posts: posts.slice(body.from ?? posts.length),
    });
  }
  res.writeHead(404).end();
});
new WebSocketServer({ server }).on('connection', (ws) => {
  sockets.add(ws);
  ws.send(JSON.stringify({ type: 'hello', connection_info: { app_id: app } }));
  ws.on('message', (b) => acks.push(JSON.parse(b).envelope_id));
  ws.on('close', () => sockets.delete(ws));
});
server.listen(8080);
