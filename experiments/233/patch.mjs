function replace(source, marker, value) {
  if (source.split(marker).length !== 2) throw Error('Unexpected receiver source');
  return source.replace(marker, () => value);
}
// This change is applied only to the temporary receiver in this experiment.
export function guard(source) {
  const at = 'export function allowed(c, m, cfg, user) {';
  return replace(
    source,
    at,
    at +
      `
  if (typeof cfg?.tester!=='string' || !/^[UW][A-Z0-9]+$/.test(cfg.tester)
    || !Object.hasOwn(cfg,'tester') || !Array.isArray(c?.pending_shared)
    || c.pending_shared.length!==0 || m?.response_metadata?.next_cursor!=='') return false;`,
  );
}
export function roster(source) {
  // #134 changes the roster after reading the task. Keep both identities
  // constant instead and vary only whether the response proves completeness.
  const members = 'members: [bot, ...members.slice(0, extra ? 2 : 1)]';
  source = replace(
    source,
    members,
    `members: [bot, members[0]], ...(!extra ? {response_metadata:{next_cursor:''}} :
   fault==='noteJoin' ? {} : {response_metadata:{next_cursor:false}})`,
  );
  return replace(
    source,
    'is_pending_ext_shared: false,',
    'is_pending_ext_shared: false, pending_shared: [],',
  );
}
