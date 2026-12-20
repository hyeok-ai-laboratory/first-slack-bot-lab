export function taskCommand(input) {
  const cmd = input
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/(?:해\s?줘|해\s?주세요|해주세요|해줘요|[.?!])+$/, '')
    .replace(/^(할 ?일|태스크) /, '업무 ');
  if (/^(?:업무 )?브리핑$/.test(cmd)) return { op: 'brief' };
  const help = { op: 'help' };
  if (/^업무(?: 목록| 리스트| 조회| 알려줘| 보여줘)?$/.test(cmd)) return { op: 'list' };
  const name = (op, s, status) =>
    /^[가-힣A-Za-z0-9 _-]{1,60}$/.test(s) && s.trim() === s
      ? { op, name: s, ...(status ? { status } : {}) }
      : help;
  let m =
    cmd.match(/^업무 (?:등록|추가|생성)[: ]+(.+)$/) ??
    cmd.match(/^(.+?) 업무(?:를)? (?:등록|추가|생성)$/) ??
    cmd.match(/^업무 (.+?) (?:등록|추가|생성)$/);
  if (m) return name('create', m[1], '대기');
  m =
    cmd.match(/^업무 조회[: ]+(.+)$/) ??
    cmd.match(/^(.+?) 업무 (?:조회|알려줘)$/) ??
    cmd.match(/^업무 (.+?) (?:조회|상태 알려줘)$/);
  if (m) return name('get', m[1]);
  m =
    cmd.match(
      /^업무 (.+?)(?: 상태를?)? (대기|진행|완료)(?:(?:으?로)? (?:변경|수정|바꿔줘|처리))?$/,
    ) ?? cmd.match(/^(.+?) 업무(?:를)? (대기|진행|완료)(?:(?:으?로)? (?:변경|수정|바꿔줘|처리))?$/);
  if (m) return name('change', m[1], m[2]);
  if (/^업무(?: |$)/.test(cmd)) return help;
}
