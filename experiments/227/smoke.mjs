import assert from 'node:assert/strict';
import { once } from 'node:events';
import { Worker } from 'node:worker_threads';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { cluster } from '../8/cluster.mjs';
import { advance } from '../34/setup.mjs';
import { importFlow } from '../support/n8n.mjs';
import { empty } from '../206/cursor.mjs';
import { restricted } from '../219/control.mjs';
import { build, dispatch } from './flow.mjs';
import { setup } from './fixture.mjs';

// Disposable owner-controlled fault injection after claim, before the next node.
// The workflow role cannot select the fault or change the underlying tables.
const faults = `
create table lab34.fault(kind text);
insert into lab34.fault values ('none');
create function lab34.trial() returns table(ticket integer)
language plpgsql security definer set search_path=pg_catalog as $$
declare kind text;
begin
 select c.ticket into ticket from lab34.claim() c;
 if not found then return; end if;
 select f.kind into kind from lab34.fault f;
 if kind='expiry' then
   update lab217.slot set last_seen=clock_timestamp()-interval '4 seconds';
 elsif kind='switch' then
   perform lab217.arm('replacement',clock_timestamp()+interval '1 minute');
   perform lab217.active('replacement');
 end if;
 return next;
end;
$$;
revoke all on function lab34.trial() from public;
grant execute on function lab34.trial() to retry_worker;`;

async function trial(baseline) {
  await cluster(async (lab) => {
    const { home, pool } = lab;
    const { bind } = await setup(pool);
    if (!baseline) await pool.query(dispatch);
    await pool.query(faults);
    const log = join(home, 'hits');
    writeFileSync(log, '');
    const worker = new Worker(new URL('./mock.mjs', import.meta.url), {
      workerData: { connection: await restricted(lab), log },
    });
    try {
      const [port] = await once(worker, 'message');
      const flow = build(port, baseline);
      const claim = flow.nodes.find((n) => n.id === 'claim');
      claim.parameters.query = 'select ticket from lab34.trial()';
      const run = await importFlow(lab, flow, 'FreeTrial227', 'retry_worker');
      let permit;
      async function fresh(name) {
        permit = await bind(name);
        assert(await permit.renew());
      }
      async function step(mode, count, state, ticket, issued = true) {
        await pool.query('update lab34.fault set kind=$1', [mode]);
        worker.postMessage({ id: permit.id, mode });
        await once(worker, 'message');
        if (mode === 'lost') {
          let failed = false;
          try {
            run();
          } catch {
            failed = true;
          }
          assert(failed);
        } else {
          const result = run();
          const rows = result.runData[claim.name][0].data.main[0];
          assert.deepEqual(
            rows.map((x) => x.json.ticket),
            issued ? [ticket] : [],
          );
          const http = flow.nodes.find((n) => n.id === 'quota');
          assert.equal(
            Boolean(result.runData[http.name]),
            issued && (baseline || !['expiry', 'switch'].includes(mode)),
          );
        }
        assert.equal(readFileSync(log, 'utf8'), 'accepted\n'.repeat(count));
        assert.deepEqual((await pool.query('select state,ticket from lab34.job')).rows, [
          { state, ticket },
        ]);
        console.log(baseline ? 'original' : 'guarded', mode, 'accepted', count, state, ticket);
      }
      await fresh('first');
      if (baseline) {
        await step('expiry', 1, 'done', 1);
        return;
      }
      await step('expiry', 0, 'waiting', 1);
      await fresh('second');
      await step('switch', 0, 'waiting', 2);
      await fresh('third');
      await step('limited', 1, 'waiting', 3);
      await pool.query(advance);
      await step('no-allowance', 1, 'waiting', 3, false);
      assert(await permit.renew());
      await step('lost', 2, 'in_flight', 4);
      await step('repeat', 2, 'in_flight', 4, false);
      assert.equal((await pool.query('select * from lab34.dispatch(4)')).rowCount, 0);
    } finally {
      await worker.terminate();
    }
  }, empty);
}
await trial(true);
await trial(false);
