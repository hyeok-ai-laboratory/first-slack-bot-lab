import { readFileSync } from 'node:fs';
import { cluster } from '../8/cluster.mjs';

export function observe(run, teamSchema) {
  return cluster(
    async (lab) => {
      await lab.pool.query(
        teamSchema ??
          `
      create table inbox(sent timestamptz,sending timestamptz,legacy_hold boolean not null default false,
        attempts integer default 0,next_try timestamptz default now(),suppressed_at timestamptz);
      create table proposal(state text not null);`,
      );
      await lab.pool.query(readFileSync(new URL('./service.sql', import.meta.url), 'utf8'));
      await run(lab);
    },
    new URL('../26/observe.sql', import.meta.url),
  );
}

export const tick = 'select lab26.tick() as recorded';
export async function socket(pool, connected, generation = 1) {
  await pool.query(
    `insert into lab60.socket values(true,clock_timestamp(),pg_postmaster_start_time(),$1,$2)
    on conflict(singleton) do update set observed=excluded.observed,boot=excluded.boot,
      connected=excluded.connected,generation=excluded.generation`,
    [connected, generation],
  );
}
