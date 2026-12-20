// Only a trusted configuration can supply the four pinned identifiers.
export function inScope(note, task, config) {
  function uuid(value) {
    if (
      typeof value !== 'string' ||
      !/^(?:[a-f0-9]{32}|[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$/i.test(
        value,
      )
    )
      return null;
    return value.replaceAll('-', '').toLowerCase();
  }
  const ids = [config?.note, config?.task, config?.database, config?.source].map(uuid);
  if (ids.includes(null) || new Set(ids).size !== 4) return false;
  const [noteId, taskId, database, source] = ids;
  function matches(page, expected) {
    return (
      page?.object === 'page' &&
      page.archived === false &&
      page.in_trash === false &&
      uuid(page.id) === expected &&
      page.parent?.type === 'data_source_id' &&
      uuid(page.parent.database_id) === database &&
      uuid(page.parent.data_source_id) === source
    );
  }
  return matches(note, noteId) && matches(task, taskId);
}

export function pinned() {
  return {
    note: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    task: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    database: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    source: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
  };
}

export function samples(config) {
  function page(id) {
    return {
      object: 'page',
      id,
      archived: false,
      in_trash: false,
      parent: {
        type: 'data_source_id',
        database_id: config.database,
        data_source_id: config.source,
      },
    };
  }
  const rows = Array.from({ length: 9 }, () => ({
    note: page(config.note),
    task: page(config.task),
  }));
  const other = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
  rows[1].task.parent.data_source_id = other;
  rows[2].note.parent.database_id = other;
  delete rows[3].task.parent;
  rows[4].note.archived = true;
  rows[5].task.in_trash = true;
  rows[6].note.parent.type = 'page_id';
  rows[7].note.parent.data_source_id = rows[7].task.parent.data_source_id = other;
  rows[8].task.id = config.task.toUpperCase().replaceAll('-', '');
  return rows;
}
