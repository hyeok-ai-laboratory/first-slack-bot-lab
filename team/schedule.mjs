import { localTime, windowFor } from './calendar.mjs';
const help =
  '시간과 내용을 확인해 주세요. 예: 5분뒤 알림줘 / 내일 오후 3시 기획 회의 등록해줘 / 매주 월요일 오전 9시 채널에 회의 알림 / 일정 목록 / 일정 #3 내일 오후 4시로 변경 / 알림 #2 취소 (한국 시간)';
function describe(row) {
  const repeat = row.every_days === 1 ? ' · 매일' : row.every_days === 7 ? ' · 매주' : '';
  return (
    '#' +
    row.id +
    ' ' +
    localTime(row.due.getTime()) +
    ' · ' +
    row.title +
    repeat +
    ' · ' +
    (row.audience === 'personal' ? 'DM' : '채널')
  );
}
async function run(db, e, channelOnly) {
  const c = e.command,
    keys = [e.scope, e.actor];
  if (channelOnly && c?.audience === 'personal')
    return '개인 알림은 테스트에서 사용할 수 없습니다. 채널 알림을 명시해 주세요.';
  if (!c || c.action === 'help') return help;
  if (c.action === 'list') {
    const times = c.period ? windowFor(c.period, Date.now()).map((x) => new Date(x)) : [null, null];
    const { rows } = await db.query(
      `select * from reservations where scope=$1 and ((actor=$2 and not $6::boolean) or audience='channel')
 and kind=$3 and active and ($4::timestamptz is null or due>=$4 and due<$5)
 order by due,id limit 21`,
      [...keys, c.kind, ...times, channelOnly],
    );
    return rows.length
      ? [
          c.kind + ' 목록 (한국 시간)',
          ...rows.slice(0, 20).map(describe),
          ...(rows.length > 20 ? ['가까운 20건 표시'] : []),
        ].join('\n')
      : '예약된 ' + c.kind + '이 없습니다.';
  }
  if (c.action === 'cancel') {
    const r = await db.query(
      "update reservations set active=false,rev=rev+1 where scope=$1 and actor=$2 and id=$3 and active and (not $4::boolean or audience='channel') returning id",
      [...keys, c.id, channelOnly],
    );
    return r.rowCount
      ? '#' + c.id + ' 예약을 취소했습니다.'
      : '본인의 활성 예약 번호를 확인해 주세요.';
  }
  if (c.at <= Date.now()) return '이미 지난 시각입니다. 새 시간을 입력해 주세요.';
  const due = new Date(c.at);
  const {
    rows: [r],
  } =
    c.action === 'move'
      ? await db.query(
          `update reservations set due=$4,title=coalesce($5,title),audience=coalesce($6,audience),every_days=coalesce(nullif($7::int,0),every_days),rev=rev+1
 where scope=$1 and actor=$2 and id=$3 and active and (not $8::boolean or audience='channel') returning *`,
          [...keys, c.id, due, c.title, c.audience, c.repeat, channelOnly],
        )
      : await db.query(
          `insert into reservations(scope,actor,thread,kind,title,due,every_days,audience) values($1,$2,$3,$4,$5,$6,$7,$8) returning *`,
          [...keys, e.thread, c.kind, c.title ?? '알림', due, c.repeat, c.audience],
        );
  if (!r) return '본인의 활성 예약 번호를 확인해 주세요.';
  return (
    r.kind +
    (c.action === 'move' ? ' 변경' : ' 등록') +
    ' 완료 (한국 시간)\n' +
    describe(r) +
    '\n취소하려면 봇을 멘션해 “' +
    r.kind +
    ' #' +
    r.id +
    ' 취소”를 보내세요.'
  );
}
// Commit command and receipt together. A replay cannot create or edit twice.
export async function schedule(db, e, channelOnly = true) {
  await db.query('begin');
  try {
    const reply = await run(db, e, channelOnly);
    await db.query('update inbox set reply=$2,channel_checked=$3 where id=$1', [
      e.id,
      reply,
      channelOnly,
    ]);
    await db.query('commit');
  } catch (error) {
    await db.query('rollback');
    throw error;
  }
}
// The row lock protects a due occurrence from simultaneous polls and cancellation.
// Skip missed repeats after downtime and enqueue one catch-up message.
export async function enqueueDue(pool, scope, channelOnly = true) {
  await pool.query(
    `with due_rows as (
 select * from reservations where scope=$1 and active and due<=now() and (not $2::boolean or audience='channel')
 order by due,id limit 10 for update skip locked
 ), added as (
 insert into inbox(id,scope,actor,thread,intent,command)
 select 'due:'||id||':'||rev||':'||extract(epoch from due),scope,actor,thread,'notify',
 jsonb_build_object('id',id,'rev',rev,'audience',audience,'title',title,'kind',kind,'due',extract(epoch from due)*1000)
 from due_rows on conflict do nothing
 )
 update reservations r set queued=true, due=case when d.every_days=0 then d.due
 else d.due+interval '24 hours'*d.every_days*(floor(extract(epoch from now()-d.due)/(86400*d.every_days))+1) end,
 active=d.every_days>0 from due_rows d where r.id=d.id`,
    [scope, channelOnly],
  );
}
export async function validAlert(db, e, channelOnly = true) {
  if (channelOnly && e.command?.audience !== 'channel') return false;
  const r = await db.query(
    'select 1 from reservations where scope=$1 and actor=$2 and id=$3 and rev=$4 and audience=$5 and queued',
    [e.scope, e.actor, e.command.id, e.command.rev, e.command.audience],
  );
  return Boolean(r.rowCount);
}
export function alertText(c) {
  return '⏰ ' + c.kind + ' #' + c.id + ' · ' + c.title + ' (' + localTime(c.due) + ' 한국 시간)';
}
