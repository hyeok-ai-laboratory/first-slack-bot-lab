import assert from 'node:assert/strict';
import test from 'node:test';
import { scheduleCommand as parse, localTime } from '../team/calendar.mjs';
import { enqueueDue, validAlert } from '../team/schedule.mjs';
import { available, cluster } from '../experiments/8/cluster.mjs';
const now = Date.parse('2026-12-21T09:30:00+09:00');
test('간격과 한국 달력, 오전 오후, 반복 규칙을 구분한다', () => {
  for (const [input, time, title, repeat] of [
    ['5분뒤 알림줘', '2026-12-21 09:35', null, 0],
    ['내일 오후 3시 종로 일정 등록해줘', '2026-12-22 15:00', '종로', 0],
    ['1시간 30분 후 회의 알려줘', '2026-12-21 11:00', '회의', 0],
    ['내일 오후 3시 회의 등록해줘', '2026-12-22 15:00', '회의', 0],
    ['매일 오전 9시 채널에 브리핑 알림', '2026-12-22 09:00', '브리핑', 1],
    ['매주 월요일 오전 9시 반 회의 알림', '2026-12-28 09:30', '회의', 7],
    ['다음 주 화요일 저녁 6시 식사 일정 등록해줘', '2026-12-29 18:00', '식사', 0],
    ['12월 25일 14:10 회의 일정 등록', '2026-12-25 14:10', '회의', 0],
  ]) {
    const c = parse(input, now);
    assert.deepEqual([localTime(c.at), c.title, c.repeat], [time, title, repeat], input);
  }
  assert.equal(parse('오늘 일정 알려줘', now).action, 'list');
  assert.equal(parse('알림 #4 취소해줘', now).id, 4);
  for (const x of [
    '0분뒤 알림줘',
    '2027-02-29 오후 3시 회의 예약',
    '어제 오후 3시 알림',
    '오늘 오전 8시 회의 등록',
    '내일 25:00 회의 일정',
    '내일 오후 3시 4시 일정 등록',
  ])
    assert.equal(parse(x, now)?.action, 'help', x);
});
test(
  '예약은 재시작 뒤에도 유지되며 중복 폴링과 수정된 회차의 발송을 차단한다',
  { skip: !available },
  async () => {
    await cluster(
      async (lab) => {
        const data = await lab.pool.query(
          "insert into reservations(scope,actor,thread,kind,title,due,every_days,audience) values ('s','u','t','알림','가상',now()-interval '3 days',1,'personal') returning id",
        );
        const db = await lab.restart();
        await Promise.all(Array.from({ length: 6 }, () => enqueueDue(db, 's', false)));
        const { rows } = await db.query("select * from inbox where intent='notify'");
        assert.equal(rows.length, 1);
        assert(await validAlert(db, rows[0], false));
        assert.equal(
          (await db.query('select due>now() as future from reservations')).rows[0].future,
          true,
        );
        await db.query('update reservations set rev=rev+1 where id=$1', [data.rows[0].id]);
        assert(!(await validAlert(db, rows[0], false)));
      },
      new URL('../team/schema.sql', import.meta.url),
    );
  },
);
