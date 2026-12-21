// The SSH command is data only. Neither arguments nor output contain credentials.
export function query(command) {
  if (command === 'status')
    return `select (case when paused then 'paused ' else 'enabled ' end) || revision
    from public.bot_write_control where singleton and public.approval_guard_ready()`;
  const version = /^observe ([1-9][0-9]{0,17})$/.exec(command);
  if (version)
    return `select case when c.revision <> ${version[1]} then 'conflict'
      when j.scope is not null then concat_ws(' ',c.revision,j.receiver,j.outcome,
        coalesce(j.timely,false)::text,j.run_samples,j.overlap_seconds,j.sampled_24h::text)
      end
      from public.bot_write_control c
      left join public.joint_observation j on j.scope=c.scope
      where c.singleton and public.approval_guard_ready()`;
  const match = /^(pause|resume) ([1-9][0-9]{0,17})$/.exec(command);
  if (!match) throw Error('status | pause N | resume N | observe N');
  return 'select public.switch_approvals(' + match[2] + ',' + (match[1] === 'pause') + ')';
}

export function report(output, command = 'status') {
  const line = output.trim();
  if (line === 'conflict') return { line, code: 3 };
  if (command.startsWith('observe ')) {
    const fields =
      /^([1-9][0-9]{0,17}) (empty|restarted|clock_error|stale|missing|offline|unconfirmed|reconnected|sampled_24h|collecting) (reading|ready|audience|unavailable|invalid|older|withdrawn|conflict|interrupted) (true|false) ([0-9]{1,19}) ([0-9]{1,19}) (true|false)$/.exec(
        line,
      );
    if (!fields || 'observe ' + fields[1] !== command) throw Error('missing observation');
    const [, revision, receiver, collection, timely, samples, seconds, met] = fields;
    const complete =
      receiver === 'sampled_24h' &&
      collection === 'ready' &&
      timely === 'true' &&
      BigInt(samples) >= 1441n &&
      BigInt(seconds) >= 86400n;
    if (String(complete) !== met) throw Error('inconsistent observation');
    return {
      code: complete ? 0 : 4,
      line: `${complete ? 'window_met' : 'window_pending'} revision=${revision} receiver=${receiver} collection=${collection} timely=${timely} samples=${samples} overlap_seconds=${seconds}`,
    };
  }
  if (!/^(paused|enabled) [1-9][0-9]{0,18}$/.test(line)) throw Error('missing status');
  return { line, code: 0 };
}
