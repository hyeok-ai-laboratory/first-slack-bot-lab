import { readFileSync } from 'node:fs';
import { fixture, evaluateBatch } from '../4/scenario.mjs';
import { fixtures, selectMentions } from '../10/mention.mjs';
import { cluster } from '../8/cluster.mjs';

export async function withSample(run) {
  await cluster(
    async (lab) => {
      const { pool } = lab;
      await pool.query(readFileSync(new URL('./evidence.sql', import.meta.url), 'utf8'));
      const { channel, events } = fixtures();
      for (const e of selectMentions(channel, events)) {
        await pool.query('insert into lab10.inbox values ($1,$2,$3,$4) on conflict do nothing', [
          e.event_id,
          e.channel,
          e.thread_ts,
          e.intent,
        ]);
      }
      const input = fixture();
      const [proposal] = evaluateBatch(input);
      const [citation] = proposal.citations;
      const cases = ['Valid', 'Draft', 'Stale', 'Edited', 'Moved', 'Conflict', 'Missing', 'Orphan'];
      for (const [i, label] of cases.entries()) {
        const task = i === 0 ? proposal.task : label;
        const source = 'note-' + task;
        const quote = task + ' → ' + proposal.after;
        const root = i === 0 ? 'EvRoot' : 'EvRoot' + label;
        if (i !== 0) {
          const ts = '1700000000.' + String(i + 1).padStart(6, '0');
          await pool.query("insert into lab10.inbox values ($1,'CLABONLY',$2,'why')", [
            'EvReply' + label,
            ts,
          ]);
          if (label === 'Orphan') continue;
          await pool.query("insert into lab10.inbox values ($1,'CLABONLY',$2,'preview')", [
            root,
            ts,
          ]);
        }
        await pool.query('insert into lab12.proposal values ($1,$2,$3,$4,$5,$6,$7)', [
          root,
          task,
          proposal.after,
          source,
          citation.revision,
          citation.line,
          quote,
        ]);
        if (label === 'Missing') continue;
        const lines =
          label === 'Edited' ? ['수정됨'] : label === 'Moved' ? ['추가', quote] : [quote];
        await pool.query('insert into lab12.note values ($1,$2,$3,$4)', [
          source,
          citation.revision + Number(label === 'Stale'),
          label !== 'Draft',
          lines,
        ]);
        if (label === 'Conflict')
          await pool.query(
            "insert into lab12.note values ('other',1,true,array['Conflict → 완료'])",
          );
      }
      await run(lab, citation);
    },
    new URL('../10/inbox.sql', import.meta.url),
  );
}
