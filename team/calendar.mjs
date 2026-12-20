const day = 86400000;
const offset = 9 * 3600000;
const weekdays = '일월화수목금토';
export const localTime = (ms) =>
  new Date(Number(ms) + offset).toISOString().slice(0, 16).replace('T', ' ');
const invalid = { action: 'help' };
export function scheduleCommand(input, now) {
  const cmd = input
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[.!?]+$/, '');
  if (!cmd || cmd.length > 200 || /[<>]/.test(cmd)) return;
  if (
    /^(?:(?:오늘|내일|이번 주|내|전체)\s*)?(?:일정|알림|리마인더)(?:이|은|을)?(?:\s*(?:목록|조회|확인|보여|알려|뭐|어떻게 돼|있어|보기)(?:해|줘|해줘|야|가 있어|줘요| 줘)?)?$/.test(
      cmd,
    )
  ) {
    return {
      action: 'list',
      period: cmd.match(/^(오늘|내일|이번 주)/)?.[1] ?? '',
      kind: cmd.includes('일정') ? '일정' : '알림',
    };
  }
  const change = cmd.match(
    /^(?:일정|알림|리마인더)\s*#?([1-9]\d{0,8})(?!\d)(?=번|을|를| )\s*(?:번)?(?:을|를)?\s*(.*(?:수정|변경|옮겨|삭제|취소).*)$/,
  );
  let rest = change ? change[2] : cmd;
  if (change && /^(?:삭제|취소)(?:해\s*줘|해)?$/.test(rest))
    return { action: 'cancel', id: Number(change[1]) };
  if (!change && !/알림|알려|리마인|일정|예약|등록/.test(cmd)) return;
  if (!change && /^(업무|할 일|할일|태스크)/.test(cmd)) return;
  const audience = /(?:^| )(?:채널에?|채널로|팀에|팀원에게|모두에게)(?: |$)/.test(rest)
    ? 'channel'
    : /(?:^| )(?:개인|나에게|나한테|DM으로|DM)(?: |$)/i.test(rest)
      ? 'personal'
      : null;
  rest = rest
    .replace(
      /(?:^| )(채널에?|채널로|팀에|팀원에게|모두에게|개인|나에게|나한테|DM으로|DM)(?= |$)/gi,
      ' ',
    )
    .trim();
  const reminder = /알림|알려|리마인/.test(rest);
  const kind = reminder ? '알림' : '일정';
  if (!change && !reminder && !/일정|등록|예약/.test(rest)) return;
  if (!change && /(취소|삭제|수정|변경)/.test(rest)) return invalid;
  const today = Math.floor((now + offset) / day) * day - offset;
  let at,
    repeat = 0;
  const relative = rest.match(
    /(?<!\S)(?:(\d{1,3})\s*시간\s*)?(?:(\d{1,5})\s*분\s*)?(?:(\d{1,3})\s*초\s*)?(뒤|후)(?:에)?(?= |$)/,
  );
  if (relative && relative.slice(1, 4).some(Boolean)) {
    const seconds =
      (Number(relative[1] || 0) * 60 + Number(relative[2] || 0)) * 60 + Number(relative[3] || 0);
    if (seconds < 1 || seconds > 365 * 86400) return invalid;
    at = now + seconds * 1000;
    rest = rest.replace(relative[0], ' ');
  } else {
    const clock = rest.match(
      /(?<!\S)(오전|오후|아침|저녁|밤)?\s*(\d{1,2})(?:(?:시)(?:\s*(반|\d{1,2}\s*분))?|:(\d{2}))(?:에|로|으로)?(?= |$)/,
    );
    if (!clock) return invalid;
    const [, meridiem, h, m, mm] = clock;
    let hour = Number(h);
    const minute = m === '반' ? 30 : parseInt(m ?? mm ?? '0', 10);
    if (minute > 59 || hour > 23) return invalid;
    if (meridiem) {
      if (hour < 1 || hour > 12) return invalid;
      hour = (hour % 12) + (/오후|저녁|밤/.test(meridiem) ? 12 : 0);
    }
    rest = rest.replace(clock[0], ' ').trim();
    const date = rest.match(
      /(?<!\S)(오늘|내일|모레|매일|매주\s*[일월화수목금토]요일|(?:(?:이번|다음)\s*주\s*)?[일월화수목금토]요일|(?:(\d{4})(?:년\s*|[-.]))?(\d{1,2})(?:월\s*|[-.])(\d{1,2})일?)(?:에)?(?= |$)/,
    );
    let base = today;
    const d = date?.[1];
    if (date) {
      rest = rest.replace(date[0], ' ');
      if (d === '내일') base += day;
      if (d === '모레') base += 2 * day;
      if (d === '매일') repeat = 1;
      if (d.endsWith('요일')) {
        const start = (new Date(today + offset).getUTCDay() + 6) % 7;
        const target = (weekdays.indexOf(d.at(-3)) + 6) % 7;
        base += (target - start + (d.startsWith('다음') ? 7 : 0)) * day;
        if (d.startsWith('매주')) repeat = 7;
      }
      if (date[3]) {
        const year = Number(date[2] ?? new Date(today + offset).getUTCFullYear());
        const month = Number(date[3]),
          dom = Number(date[4]);
        base = Date.UTC(year, month - 1, dom) - offset;
        if (
          year < 2000 ||
          month < 1 ||
          month > 12 ||
          dom < 1 ||
          new Date(base + offset).getUTCDate() !== dom
        )
          return invalid;
      }
    }
    at = base + (hour * 60 + minute) * 60000;
    if (at <= now) {
      if (!d || repeat === 1) at += day;
      else if (d.endsWith('요일') && !d.startsWith('이번')) at += 7 * day;
    }
  }
  if (
    at <= now ||
    !Number.isFinite(at) ||
    /어제|그제|지난|오늘|내일|모레|매일|매주|매달|매월|평일|주말|[월화수목금토일]요일|\d+\s*(?:시|분|초|월|일|:)|오전|오후/.test(
      rest,
    )
  )
    return invalid;
  const title = rest
    .trim()
    .replace(/^(?:일정|알림|리마인더)(?:\s*등록)?\s*/, '')
    .replace(
      /\s*(?:(?:일정|알림|리마인더|리마인드)(?:을|를)?\s*)?(?:등록|추가|예약|설정|수정|변경|잡아|알려|옮겨|맞춰)?(?:해)?\s*(?:줘요?|주세요)?$/,
      '',
    )
    .replace(/(?:으)?로$/, '')
    .trim();
  if (title.length > 90 || (!title && kind === '일정' && !change)) return invalid;
  return {
    action: change ? 'move' : 'create',
    id: change ? Number(change[1]) : null,
    at,
    repeat,
    kind,
    title: title || null,
    audience: audience ?? (change ? null : reminder ? 'personal' : 'channel'),
  };
}
export function windowFor(period, now) {
  const start = Math.floor((now + offset) / day) * day - offset;
  if (period === '이번 주')
    return [start, start + (7 - ((new Date(start + offset).getUTCDay() + 6) % 7)) * day];
  const t = start + (period === '내일' ? day : 0);
  return [t, t + day];
}
