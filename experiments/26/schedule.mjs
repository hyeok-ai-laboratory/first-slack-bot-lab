import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { randomInt } from 'node:crypto';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { cluster } from '../8/cluster.mjs';
import { importFlow } from '../support/n8n.mjs';
import flow from '../../workflows/observation.json' with { type: 'json' };

await cluster(
  async (lab) => {
    const id = 'ScheduleLab26';
    await importFlow(lab, flow, id);
    const options = {
      cwd: lab.home,
      env: {
        HOME: lab.home,
        PATH: process.env.PATH,
        N8N_USER_FOLDER: lab.home,
        DB_TYPE: 'sqlite',
        N8N_LISTEN_ADDRESS: '127.0.0.1',
        N8N_PORT: String(randomInt(30000, 45000)),
        N8N_RUNNERS_BROKER_LISTEN_ADDRESS: '127.0.0.1',
        N8N_RUNNERS_BROKER_PORT: String(randomInt(45001, 55000)),
        N8N_DIAGNOSTICS_ENABLED: 'false',
        N8N_VERSION_NOTIFICATIONS_ENABLED: 'false',
        N8N_TEMPLATES_ENABLED: 'false',
        N8N_COMMUNITY_PACKAGES_ENABLED: 'false',
        N8N_PERSONALIZATION_ENABLED: 'false',
        N8N_PUBLIC_API_DISABLED: 'true',
      },
      stdio: 'ignore',
    };
    execFileSync('n8n', ['publish:workflow', '--id=' + id], { ...options, timeout: 90000 });
    const child = spawn('n8n', ['start'], options);
    const closed = once(child, 'close');
    try {
      for (let i = 0; i < 165; i++) {
        await delay(1000);
        assert.equal(child.exitCode, null, 'local n8n exited');
        const {
          rows: [row],
        } = await lab.pool.query('select * from lab26.current_report()');
        if (Number(row.samples) >= 2) {
          console.log(row);
          assert.equal(row.state, 'collecting');
          assert.ok(Number(row.elapsed_seconds) >= 45 && Number(row.elapsed_seconds) <= 90);
          return;
        }
      }
      throw Error('예약 실행 2건 미확인');
    } finally {
      child.kill('SIGTERM');
      const force = setTimeout(() => child.kill('SIGKILL'), 15000);
      try {
        await closed;
      } finally {
        clearTimeout(force);
      }
    }
  },
  new URL('./observe.sql', import.meta.url),
);
