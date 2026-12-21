// The SSH command is data only. Neither arguments nor output contain credentials.
export function query(command) {
  if (command === 'status')
    return `select (case when paused then 'paused ' else 'enabled ' end) || revision
    from public.bot_write_control where singleton and public.approval_guard_ready()`;
  const match = /^(pause|resume) ([1-9][0-9]{0,17})$/.exec(command);
  if (!match) throw Error('status | pause N | resume N');
  return 'select public.switch_approvals(' + match[2] + ',' + (match[1] === 'pause') + ')';
}

export function report(output) {
  const line = output.trim();
  if (line === 'conflict') return { line, code: 3 };
  if (!/^(paused|enabled) [1-9][0-9]{0,18}$/.test(line)) throw Error('missing status');
  return { line, code: 0 };
}
