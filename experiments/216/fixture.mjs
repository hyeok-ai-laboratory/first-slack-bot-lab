import { writeFileSync, readFileSync, unlinkSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { plan } from '../170/check.mjs';
import { initial } from '../170/gate.mjs';
import { pin } from '../181/binding.mjs';
import { target } from './access.mjs';

export function prepare(home, port, now = Date.now()) {
  mkdirSync(home, { mode: 0o700 });
  const data = plan(now);
  const original = JSON.stringify(data);
  const team = target(port);
  const expected = pin(
    () => original,
    () => team,
    () => Date.parse(data.start),
  );
  function restore() {
    writeFileSync(join(home, 'credit.json'), original);
    writeFileSync(join(home, 'team.env'), team);
  }
  restore();
  writeFileSync(join(home, 'pin'), expected);
  writeFileSync(join(home, 'runtime-state.json'), JSON.stringify(initial()));
  return { expected, restore };
}
export function change(home, kind) {
  if (kind === 'target') writeFileSync(join(home, 'team.env'), 'changed');
  else if (kind === 'loss') unlinkSync(join(home, 'credit.json'));
  else if (kind === 'cap') {
    const file = join(home, 'credit.json');
    const d = JSON.parse(readFileSync(file, 'utf8'));
    Object.values(d.monthly)[0].existingKrw++;
    writeFileSync(file, JSON.stringify(d));
  } else throw Error('unknown condition');
}
