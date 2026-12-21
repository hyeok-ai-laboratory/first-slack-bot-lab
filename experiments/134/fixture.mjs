// Only the local test fixture changes the audience. Do not alter authorization logic.
export function inject(code) {
  function replace(anchor, replacement) {
    if (code.split(anchor).length !== 2) throw Error('Unexpected fixture');
    code = code.replace(anchor, replacement);
  }
  replace('let fault;', 'let fault, changes=0, extra=false;');
  replace('members: [bot, ...members]', 'members: [bot, ...members.slice(0, extra ? 2 : 1)]');
  replace(
    "if ('fault' in body) fault = body.fault;",
    "if ('fault' in body) { fault = body.fault; extra=false; }",
  );
  replace('      writes,', '      changes, extra, writes,');
  for (const [anchor, condition] of [
    ["if (url === '/pages/' + cfg.task) {", "req.method==='GET' && fault==='noteJoin'"],
    ["if (url === '/data_sources/' + cfg.source + '/query') {", "fault==='taskJoin'"],
  ])
    replace(anchor, anchor + ' if(!extra && ' + condition + '){extra=true;changes++;}');
  return code;
}
