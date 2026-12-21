import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { evaluate } from '../170/gate.mjs';

// Only inspect the receiver's journal. The observer is not a second writer.
export function current(home, clock = Date.now) {
  try {
    const state = JSON.parse(readFileSync(join(home, 'runtime-state.json'), 'utf8'));
    const raw = readFileSync(join(home, 'credit.json'), 'utf8');
    const next = evaluate(raw, state, clock());
    return next.plan === state.plan ? next.plan : null;
  } catch {
    return null;
  }
}

export function observation(command, digest) {
  const match = /^observe ([1-9][0-9]{0,17})$/.exec(command);
  if (!match || !(digest === null || (typeof digest === 'string' && /^[a-f0-9]{64}$/.test(digest))))
    throw Error('invalid observation');
  const arg = digest === null ? 'null' : "'" + digest + "'";
  return `select case when c.revision <> ${match[1]} then 'conflict'
    when j.scope is not null and w.scope is not null then
    concat_ws(' ',c.revision,j.receiver,j.outcome,coalesce(j.timely,false)::text,
      least(w.service_samples,w.cost_samples),w.common_seconds,w.sampled_24h::text)
    end from public.bot_write_control c
    left join public.joint_observation j on j.scope=c.scope
    left join public.cost_observation(${arg}) w on w.scope=c.scope
    where c.singleton and public.approval_guard_ready()`;
}

// Wrap only the temporary copy of the pinned SSH command.
export function wrap(source) {
  const before = 'sql = query(command);';
  const after = 'const { line, code } = report(result.stdout, command);';
  if ([before, after].some((part) => source.split(part).length !== 2))
    throw Error('unexpected command');
  return (
    `import { current,observation } from '../experiments/202/observe.mjs';
const home=fileURLToPath(new URL('../',import.meta.url));
let digest;
` +
    source
      .replace(
        before,
        `sql=query(command);
    if (command.startsWith('observe ')) {
      digest=current(home);
      sql=observation(command,digest);
    }`,
      )
      .replace(
        after,
        `if (command.startsWith('observe ') && digest!==current(home)) throw Error('changed plan');
    ` + after,
      )
  );
}
