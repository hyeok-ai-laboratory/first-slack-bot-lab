import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { access, transport } from '../experiments/216/access.mjs';
import { prepare, change } from '../experiments/216/fixture.mjs';
const port = 32007,
  body = { page_size: 20 };
function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), 'page-cost-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const home = join(dir, 'fixture');
  const now = Date.parse('2030-01-31T14:59:59Z');
  const { expected, restore } = prepare(home, port, now);
  const open = (time = now) => access(home, port, expected, () => time);
  return { home, open, restore, now };
}
for (const kind of ['target', 'loss', 'cap']) {
  test('응답 처리 중 변경과 입력 복원 뒤 재시작을 차단한다 ' + kind, async (t) => {
    const { home, open, restore } = setup(t);
    let sent = 0;
    const send = async () => {
      sent++;
      return {
        status: 200,
        text: async () => {
          change(home, kind);
          return 'ok';
        },
      };
    };
    const request = transport(port, open(), send);
    assert.equal(await request(body), null);
    restore();
    assert.equal(await request(body), null);
    assert.equal(await transport(port, open(), send)(body), null);
    assert.equal(sent, 1);
  });
}
test('허용하지 않은 포트, 만료 시각 및 잘못된 커서에서 전송하지 않는다', async (t) => {
  const { open, now } = setup(t);
  let sent = 0;
  const send = async () => {
    sent++;
    return new Response('test');
  };
  const check = open();
  assert.equal(await transport(port + 1, check, send)(body), null);
  assert.equal(await transport(port, check, send)({ ...body, start_cursor: ' ' }), null);
  assert.equal(await transport(port, open(now + 86400000), send)(body), null);
  assert.equal(sent, 0);
});
test('응답 유실 중 대상 변경도 기록하며 연속 요청을 겹치지 않는다', async (t) => {
  const { home, open, restore } = setup(t);
  let sent = 0;
  const send = async () => {
    sent++;
    change(home, 'target');
    throw Error('lost');
  };
  const request = transport(port, open(), send);
  assert.deepEqual(await Promise.all([request(body), request(body)]), [null, null]);
  restore();
  assert.equal(await transport(port, open(), send)(body), null);
  assert.equal(sent, 1);
});
test('커서가 주소처럼 생겨도 고정한 로컬 주소에 본문으로만 전달한다', async (t) => {
  const { home, open } = setup(t);
  const data = { ...body, start_cursor: 'https://invalid.example/next' };
  const request = transport(port, open(), async (url, options) => {
    assert.equal(new URL(url).origin, 'http://127.0.0.1:' + port);
    assert.equal(options.redirect, 'error');
    assert.deepEqual(JSON.parse(options.body), data);
    return new Response('ok');
  });
  assert.equal(await request(data), 'ok');
  writeFileSync(join(home, 'pin'), '[null]');
  assert.equal(await request(data), null);
});
