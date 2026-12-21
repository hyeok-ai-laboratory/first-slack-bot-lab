// A local eligibility check only. The approved identities must be supplied
// independently of the channel and membership responses.
const user = (id) => typeof id === 'string' && /^[UW][A-Z0-9]+$/.test(id);
export function permitted(cfg, body, info, list) {
  const e = body?.event,
    c = info?.channel,
    m = list?.members;
  if (
    !cfg ||
    !user(cfg.tester) ||
    !user(cfg.bot) ||
    cfg.bot === cfg.tester ||
    typeof cfg.team !== 'string' ||
    !/^T[A-Z0-9]+$/.test(cfg.team) ||
    typeof cfg.app !== 'string' ||
    !/^A[A-Z0-9]+$/.test(cfg.app) ||
    typeof cfg.channel !== 'string' ||
    !/^[CG][A-Z0-9]+$/.test(cfg.channel)
  )
    return false;
  if (
    body?.type !== 'event_callback' ||
    body.team_id !== cfg.team ||
    body.api_app_id !== cfg.app ||
    body.is_ext_shared_channel !== false ||
    e?.type !== 'app_mention' ||
    e.channel !== cfg.channel ||
    e.user !== cfg.tester ||
    e.bot_id ||
    e.subtype
  )
    return false;
  if (
    info?.ok !== true ||
    c?.id !== cfg.channel ||
    c.context_team_id !== cfg.team ||
    c.is_private !== true ||
    c.is_member !== true ||
    !(c.is_channel === true || c.is_group === true) ||
    !Array.isArray(c.pending_shared) ||
    c.pending_shared.length !== 0
  )
    return false;
  for (const flag of [
    'is_archived',
    'is_shared',
    'is_ext_shared',
    'is_org_shared',
    'is_im',
    'is_mpim',
    'is_pending_ext_shared',
  ]) {
    if (c[flag] !== false) return false;
  }
  return (
    list?.ok === true &&
    list.response_metadata?.next_cursor === '' &&
    Array.isArray(m) &&
    m.length === 2 &&
    m.includes(cfg.bot) &&
    m.includes(cfg.tester)
  );
}
