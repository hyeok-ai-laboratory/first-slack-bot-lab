// These functions also run inside standalone n8n Code nodes. Keep them self-contained.
export function fixture() {
  const tasks = ['A', 'B', 'C', 'D', 'E', 'F'].map((id) => ({ id, status: '대기' }));
  const notes = [];
  const decisions = [];
  function add(task, source, status, { confirmed = true, next = status, revision = 2 } = {}) {
    notes.push({ id: source, revision: 2, confirmed, lines: [task + ' → ' + status] });
    decisions.push({ source, revision, task, next });
  }
  add('A', 'note-A', '진행');
  add('B', 'note-B', '진행', { confirmed: false });
  add('C', 'note-C', '진행', { next: '완료' });
  add('D', 'note-D', '진행');
  add('D', 'alternate', '완료');
  add('E', 'note-E', '진행', { revision: 1 });
  add('F', 'note-F', '대기');
  decisions.push({ ...decisions[0] });
  return { tasks, notes, decisions };
}

export function evaluateBatch({ tasks, notes, decisions }) {
  function index(rows) {
    const result = new Map();
    for (const row of rows) {
      if (typeof row.id !== 'string' || !/^[A-Za-z0-9-]+$/.test(row.id) || result.has(row.id))
        throw new Error('식별자 누락 또는 중복');
      result.set(row.id, row);
    }
    return result;
  }
  const documents = index(notes);
  const work = index(tasks);
  const states = new Set(['대기', '진행', '완료']);
  const outcomes = [];
  const groups = new Map();
  for (const { source, revision, task, next } of decisions) {
    const note = documents.get(source);
    const item = work.get(task);
    if (
      !item ||
      !states.has(item.status) ||
      !states.has(next) ||
      note?.confirmed !== true ||
      !Number.isSafeInteger(revision) ||
      revision < 1 ||
      revision !== note.revision ||
      !Array.isArray(note.lines)
    )
      continue;
    const quote = task + ' → ' + next;
    const line = note.lines.indexOf(quote);
    if (line < 0) continue;
    if (!groups.has(task)) groups.set(task, new Map());
    const targets = groups.get(task);
    if (!targets.has(next)) targets.set(next, new Map());
    targets.get(next).set(source, { source, revision, line: line + 1, quote });
  }
  for (const task of [...groups.keys()].sort()) {
    const targets = groups.get(task);
    if (targets.size > 1) {
      outcomes.push({ task, result: 'conflict' });
      continue;
    }
    const [[after, evidence]] = targets;
    const before = work.get(task).status;
    if (before === after) continue;
    const citations = [...evidence.keys()].sort().map((key) => evidence.get(key));
    outcomes.push({ task, result: 'proposal', before, after, citations });
  }
  return outcomes;
}
