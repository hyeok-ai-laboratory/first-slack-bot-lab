import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync, renameSync, unlinkSync } from 'node:fs';
import { pin } from '../181/binding.mjs';
import { guard } from './guard.mjs';
import { until } from '../74/events.mjs';

export function lab(home, fixtureTarget, mode, control) {
  const team = home + '/team.env';
  const token = home + '/pin';
  const file = home + '/team/api.mjs';
  const source = readFileSync(file, 'utf8');
  assert.match(source, /const mock = true;/);
  assert.match(source, /http:\/\/127\.0\.0\.1:\d+\//);
  const original = JSON.stringify(fixtureTarget);
  const readTeam = () => readFileSync(team, 'utf8');
  const readPin = () => readFileSync(token, 'utf8');
  const write = (path, raw) => {
    writeFileSync(path + '.tmp', raw, { mode: 0o600 });
    renameSync(path + '.tmp', path);
  };
  write(team, original);
  const runtime = 'export const runtime=receiver(process.cwd());';
  const gate = "if (purpose!=='read'&&!enabled())";
  for (const marker of [runtime, gate]) assert.equal(source.split(marker).length, 2);
  let parent;
  return {
    prepare(data) {
      assert.equal(readTeam(), original);
      const value = pin(
        () => readFileSync(home + '/credit.json', 'utf8'),
        readTeam,
        () => Date.parse(data.start),
      );
      write(token, value);
      parent = guard(home, readTeam, readPin);
      // Bind the worker to the same immutable expectation as its supervisor.
      const code = `
      import {guard as bindWorker} from ${JSON.stringify(new URL('./guard.mjs', import.meta.url).href)};
      import {readFileSync as readInput} from 'node:fs';
      const binding=bindWorker(process.cwd(),()=>readInput('team.env','utf8'),()=>{
        const value=readInput('pin','utf8');
        return value===${JSON.stringify(value)}?value:'';
      });
      export const runtime=binding.check;`;
      write(
        file,
        source
          .replace(runtime, () => code)
          .replace(
            gate,
            () => `
        if(purpose==='write'&&existsSync('switch-target'))renameSync('switch-target','team.env');
        ${gate}`,
          ),
      );
    },
    allowed: () => !!parent.check(),
    current: (plan) => parent.current(plan),
    async change(thread) {
      if (mode === 'target-idle') {
        write(team, 'changed');
        return 0;
      }
      write(home + '/switch-target', 'changed');
      const e = {
        cmd: '승인',
        thread,
        ts: (Date.now() / 1000).toFixed(3) + '987',
        id: 'Changed',
        i: 0,
      };
      await control({ events: [e, e] });
      await until(
        'worker observed change',
        () =>
          readTeam() === 'changed' &&
          existsSync(home + '/target-stop') &&
          readFileSync(home + '/target-stop', 'utf8') === 'paused',
      );
      // Restore before the next supervisor poll. The worker latch must survive.
      write(team, original);
      assert.equal(
        parent.current(JSON.parse(readFileSync(home + '/runtime-state.json', 'utf8')).plan),
        false,
      );
      return 2;
    },
    restore() {
      write(team, original);
      if (existsSync(home + '/target-stop')) unlinkSync(home + '/target-stop');
    },
  };
}
