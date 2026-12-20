import { pool, cfg, init, slack, mock } from './api.mjs';
import { parse } from './policy.mjs';
export async function listen(emit) {
  await init();
  let stopped = false,
    socket,
    retry,
    busy = false;
  async function connect() {
    try {
      const { url } = await slack('apps.connections.open');
      if (stopped) return;
      if (!mock && !url.startsWith('wss://')) throw Error('secure socket required');
      const ws = (socket = new WebSocket(url));
      let app;
      ws.onmessage = async ({ data }) => {
        try {
          const msg = JSON.parse(data);
          if (msg.type === 'hello') {
            app = msg.connection_info.app_id;
            return;
          }
          if (msg.type === 'disconnect') {
            ws.close();
            return;
          }
          if (!msg.envelope_id) return;
          const e = app && msg.type === 'events_api' && parse(msg.payload, { ...cfg, app });
          if (e)
            await pool.query(
              'insert into inbox(id,scope,actor,thread,intent,event_ts) values($1,$2,$3,$4,$5,$6) on conflict do nothing',
              [e.id, cfg.scope, e.actor, e.thread, e.intent, e.ts],
            );
          ws.send(JSON.stringify({ envelope_id: msg.envelope_id }));
        } catch {
          console.warn('Envelope not acknowledged');
        }
      };
      ws.onerror = () => ws.close();
      ws.onclose = () => {
        if (!stopped) retry = setTimeout(connect, 3000);
      };
    } catch {
      if (!stopped) retry = setTimeout(connect, 5000);
    }
  }
  connect();
  const timer = setInterval(
    async () => {
      if (busy || stopped) return;
      busy = true;
      try {
        const { rows } = await pool.query(
          `update inbox set next_try=now()+interval '90 seconds', attempts=attempts+1
 where id=(select id from inbox where scope=$1 and sent is null and sending is null and not legacy_hold and suppressed_at is null and attempts<5 and next_try<=now()
 order by received,id for update skip locked limit 1) returning id`,
          [cfg.scope],
        );
        if (rows[0]) emit(rows[0]);
      } catch {
        console.warn('Inbox unavailable');
      } finally {
        busy = false;
      }
    },
    mock ? 80 : 1400,
  );
  return async () => {
    stopped = true;
    clearInterval(timer);
    clearTimeout(retry);
    socket?.close();
  };
}
