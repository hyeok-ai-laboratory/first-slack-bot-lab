import assert from 'node:assert/strict';

function once(code, marker, replacement) {
  assert.equal(code.split(marker).length, 2, 'unexpected mock source');
  return code.replace(marker, replacement);
}
export function configure(code) {
  assert.match(code, /const mock = true;/);
  const auth = 'bot: auth.user_id,';
  return "process.env.LAB_WRITE_CONTROL='1';\n" + once(code, auth, auth + "tester:'ULABUSER',");
}
export function inject(code) {
  code = once(code, 'let fault;', 'let fault, pageReads=0, joinedChecks=0;');
  code = once(code, '      writes,', '      writes, pageReads, joinedChecks,');
  return once(
    code,
    "if (url === '/conversations.members') return send({ members: [bot, ...members] });",
    `if (url.startsWith('/pages/')) pageReads++;
   if (url === '/conversations.members') {
     const joined = fault === 'joined';
     if (joined) joinedChecks++;
     return send({members: [bot, ...members.slice(0, joined ? 2 : 1)]});
   }`,
  );
}
