import { pinned } from '../27/boundary.mjs';
import { external } from './transport.mjs';
export function page(n, withdrawn = false) {
  const cfg = pinned();
  return {
    object: 'page',
    id: external(n),
    archived: false,
    in_trash: false,
    parent: { type: 'data_source_id', database_id: cfg.database, data_source_id: cfg.source },
    revision: withdrawn ? 2 : 1,
    confirmed: !withdrawn,
    decision: (n % 2 ? 'A' : 'B') + ' → 진행',
  };
}
export function list(offset = 0, withdrawn = false) {
  return {
    object: 'list',
    results: Array.from({ length: 20 }, (_, i) =>
      page(offset + i + 1, withdrawn && offset === 0 && i === 0),
    ),
    has_more: offset < 100,
    next_cursor: offset < 100 ? 'p' + (offset / 20 + 1) : null,
  };
}
