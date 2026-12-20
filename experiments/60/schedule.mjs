import assert from 'node:assert/strict';
import { schedule } from '../26/schedule.mjs';
import { observe, socket } from './setup.mjs';
import flow from '../../workflows/service-observation.json' with { type: 'json' };

await observe(async (lab) => {
  let recovered = false;
  await socket(lab.pool, false);
  await schedule(lab, flow, 'ScheduleLab60', async () => {
    await socket(lab.pool, recovered, recovered ? 2 : 1);
    const {
      rows: [row],
    } = await lab.pool.query(flow.nodes[1].parameters.query);
    if (row.db_state === 'empty') return false;
    if (!recovered) {
      assert.equal(row.service_state, 'offline');
      assert.equal(row.offline, 1);
      console.log('first', row.service_state, row.clean_samples);
      recovered = true;
      return false;
    }
    if (!row.clean_samples) return false;
    assert.equal(row.service_state, 'collecting');
    assert.equal(row.clean_samples, 1);
    assert.equal(row.offline, 1);
    const {
      rows: [db],
    } = await lab.pool.query('select * from lab26.current_report()');
    assert.equal(Number(db.samples), 2);
    assert(Number(db.elapsed_seconds) >= 45 && Number(db.elapsed_seconds) <= 90);
    console.log(
      'recovered',
      row.service_state,
      row.clean_samples,
      'DB samples',
      db.samples,
      'seconds',
      db.elapsed_seconds,
    );
    return true;
  });
});
