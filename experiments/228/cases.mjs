function sample(approval) {
  const cfg = { team: 'TLAB', app: 'ALAB', channel: 'CLAB', bot: 'UBOT', tester: 'UTEST' };
  const body = {
    type: 'event_callback',
    event_id: 'EvLab',
    team_id: cfg.team,
    api_app_id: cfg.app,
    is_ext_shared_channel: false,
    event: {
      type: 'app_mention',
      channel: cfg.channel,
      user: cfg.tester,
      ts: '1900000001.000001',
      text: '<@UBOT> 회의록 반영해줘',
    },
  };
  if (approval) Object.assign(body.event, { text: '<@UBOT> 승인', thread_ts: '1900000000.000001' });
  const info = {
    ok: true,
    channel: {
      id: cfg.channel,
      context_team_id: cfg.team,
      is_private: true,
      is_member: true,
      is_channel: true,
      is_archived: false,
      is_shared: false,
      is_ext_shared: false,
      is_org_shared: false,
      is_im: false,
      is_mpim: false,
      is_pending_ext_shared: false,
      pending_shared: [],
    },
  };
  const list = { ok: true, members: [cfg.tester, cfg.bot], response_metadata: { next_cursor: '' } };
  return { cfg, body, info, list };
}
export function cases() {
  const variants = {
    normal: () => {},
    reverse: ({ list }) => list.members.reverse(),
    extra: ({ list }) => list.members.push('UOTHER'),
    outsider: ({ body, list }) => {
      body.event.user = 'UOTHER';
      list.members[0] = 'UOTHER';
    },
    duplicate: ({ list }) => list.members.push('UTEST'),
    missingTester: ({ cfg }) => delete cfg.tester,
    missingBot: ({ list }) => list.members.pop(),
    incomplete: ({ list }) => (list.response_metadata.next_cursor = 'page2'),
    missingCursor: ({ list }) => delete list.response_metadata,
    malformedCursor: ({ list }) => (list.response_metadata.next_cursor = false),
    missingFlags: ({ info }) => delete info.channel.is_shared,
    malformedPending: ({ info }) => (info.channel.pending_shared = {}),
    publicChannel: ({ info }) => (info.channel.is_private = false),
    shared: ({ info }) => (info.channel.is_shared = true),
    external: ({ body }) => (body.is_ext_shared_channel = true),
    wrongTeam: ({ body }) => (body.team_id = 'TOTHER'),
    wrongChannel: ({ body }) => (body.event.channel = 'COTHER'),
    wrongApp: ({ body }) => (body.api_app_id = 'AOTHER'),
  };
  return [false, true].flatMap((approval) =>
    Object.entries(variants).map(([label, change]) => {
      const data = sample(approval);
      change(data);
      return {
        ...data,
        label,
        expected: label === 'normal' || label === 'reverse',
        intent: approval ? 'approve' : 'preview',
      };
    }),
  );
}
