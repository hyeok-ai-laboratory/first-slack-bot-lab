import assert from 'node:assert/strict';

// The pinned, loopback-only fixture assigns these IDs by index.
const members = ['ULABUSER', 'ULAB2', 'ULAB3', 'ULAB4', 'ULAB5', 'ULAB6'];

export function group(first) {
  assert.equal(first.length, members.length);
  return first.map((event, i) => ({ ...event, i }));
}

export function follow(first, next) {
  return next.map((event) => {
    const root = first.find((item) => item.ts === event.thread);
    assert(root);
    return { ...event, i: root.i };
  });
}

export function checkActors(events, rows) {
  assert.equal(new Set(events.map((e) => e.i)).size, 6);
  assert.equal(rows.length, events.length);
  for (const event of events) {
    const id = 'Ev' + event.id;
    const actor = members[event.i];
    assert.ok(actor);
    assert.deepEqual(
      rows.find((r) => r.id === id),
      { id, actor, thread: event.thread ?? event.ts },
    );
  }
}
