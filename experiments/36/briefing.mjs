import { readFileSync } from 'node:fs';
import { progress } from '../24/progress.mjs';
import { inScope, pinned } from '../27/boundary.mjs';
import { queued } from '../34/setup.mjs';

export function briefing(run) {
  return queued(async (lab) => {
    await lab.pool.query(readFileSync(new URL('./briefing.sql', import.meta.url), 'utf8'));
    await run(lab);
  });
}

function plain(parts) {
  if (Array.isArray(parts) && parts.length === 1 && parts[0]?.type === 'text')
    return parts[0].plain_text;
}

export function collect(note, task, github) {
  if (!inScope(note, task, pinned()) || note.properties?.확정?.checkbox !== true) return {};
  const state = plain(task.properties?.상태?.rich_text);
  if (plain(task.properties?.제목?.title) !== 'A' || !['대기', '진행', '완료'].includes(state))
    return {};

  // #24 has a single synthetic mapping. Use it only after the #27 identity checks.
  const mapped = {
    object: task.object,
    id: 'TaskLab',
    archived: task.archived,
    in_trash: task.in_trash,
    parent: { type: task.parent.type, data_source_id: 'SourceLab' },
    properties: { State: { select: { name: state } } },
  };
  const checked = progress(mapped, github);
  return checked.result === 'linked' ? checked : { task: state };
}

// Commit invalidation before either service is contacted. Never reuse a failed read.
export async function refresh(pool, read) {
  const {
    rows: [{ ticket }],
  } = await pool.query(`
    update lab36.latest set ticket=ticket+1, started=s.observed_at, reading=true,
      task=null, issue=null, pr=null, project=null from lab14.scenario s returning ticket`);
  const { note, task, github } = await read();
  const row = collect(note, task, github);
  const result = await pool.query(
    `
    update lab36.latest set reading=false, task=$2, issue=$3, pr=$4, project=$5
    where ticket=$1 and reading`,
    [ticket, row.task, row.issue, row.pr, row.project],
  );
  return result.rowCount;
}
