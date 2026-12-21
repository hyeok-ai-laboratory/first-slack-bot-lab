import { readFileSync, existsSync, unlinkSync } from 'node:fs';
import assert from 'node:assert/strict';

export function exercise({ config, ids, rows, log, mode, file }) {
  const deliver = globalThis.fetch;
  let changes = 0;
  const task = '/v1/pages/' + ids.task;
  globalThis.fetch = async (url, options) => {
    const { hostname, pathname } = new URL(url);
    if (hostname === 'slack.com' && pathname === '/api/chat.postMessage') {
      log('post-attempt');
      const data = JSON.parse(options.body);
      assert.equal(options.method, 'POST');
      assert.equal(data.channel, config.SLACK_CHANNEL);
      assert.equal(data.thread_ts, readFileSync(file + '.thread', 'utf8'));
      assert.equal(data.mrkdwn, false);
      log('post');
      return Response.json({
        ok: true,
        channel: data.channel,
        ts: (Date.now() / 1000).toFixed(3) + '000',
      });
    }
    if (hostname === 'api.notion.com' && pathname === task) {
      if (options.method === 'PATCH') {
        log('patch');
        const { properties } = JSON.parse(options.body);
        assert.equal(properties.상태.rich_text[0].text.content, '진행');
        rows[5].properties.상태.rich_text[0].plain_text = '진행';
        rows[5].last_edited_time = '2030-01-01T00:01:00Z';
        changes++;
        if (mode === 'lost') {
          log('lost');
          throw Error('Response lost');
        }
        return Response.json(rows[5]);
      }
      if (changes && options.method === 'GET') log('readback');
    }
    return deliver(url, options);
  };
  const Base = globalThis.WebSocket;
  globalThis.WebSocket = class extends Base {
    static OPEN = 1;
    readyState = 1;
    constructor(url) {
      super(url);
      this.timer = setInterval(() => {
        if (!this.onmessage) return;
        if (!this.hello) {
          this.onmessage({
            data: JSON.stringify({ type: 'hello', connection_info: { app_id: 'ALAB' } }),
          });
          this.hello = true;
        }
        if (!existsSync(file)) return;
        const group = JSON.parse(readFileSync(file, 'utf8'));
        unlinkSync(file);
        for (const msg of group) this.onmessage({ data: JSON.stringify(msg) });
      }, 80);
    }
    send(raw) {
      const { envelope_id } = JSON.parse(raw);
      assert.match(envelope_id, /^Env[A-Za-z0-9]+$/);
      log('ack-' + envelope_id);
    }
    close() {
      clearInterval(this.timer);
      this.readyState = 3;
      super.close();
    }
  };
}
