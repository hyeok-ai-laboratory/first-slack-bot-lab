// Manual fixtures, not a verified Slack request or a live channel lookup.
export function fixtures() {
  const channel = {
    id: 'CLABONLY',
    context_team_id: 'TLABONLY',
    is_channel: true,
    is_private: true,
    is_member: true,
    is_im: false,
    is_mpim: false,
    is_archived: false,
    is_shared: false,
    is_ext_shared: false,
    is_org_shared: false,
    is_pending_ext_shared: false,
  };
  const root = '1700000000.000001';
  const event = {
    type: 'app_mention',
    user: 'ULABUSER',
    channel: 'CLABONLY',
    ts: root,
    text: '<@ULABBOT> 회의록 반영해줘',
  };
  const base = {
    type: 'event_callback',
    team_id: 'TLABONLY',
    api_app_id: 'ALABONLY',
    event_id: 'EvRoot',
    is_ext_shared_channel: false,
    event,
  };
  const reply = {
    ...base,
    event_id: 'EvReply',
    event: { ...event, ts: '1700000001.000002', thread_ts: root, text: '<@ULABBOT> 그 이유는?' },
  };
  const rejected = [
    { team_id: 'TOTHER' },
    { api_app_id: 'AOTHER' },
    { is_ext_shared_channel: true },
    { event: { ...event, user: 'UOTHER' } },
    { event: { ...event, channel: 'COTHER' } },
    { event: { ...event, bot_id: 'BOTHER' } },
    { event: { ...event, channel: 'DLABDM' } },
    { event: { ...event, text: '<@ULABBOT> 승인' } },
  ];
  return {
    channel,
    events: [
      base,
      reply,
      ...rejected.map((patch, i) => ({ ...base, ...patch, event_id: 'EvBad' + i })),
      base,
    ],
  };
}

// Called only after trusted metadata lookup. Never accept channel flags from a callback.
export function selectMentions(channel, events) {
  const team = 'TLABONLY';
  const destination = 'CLABONLY';
  if (
    channel?.id !== destination ||
    channel.context_team_id !== team ||
    channel.is_channel !== true ||
    channel.is_private !== true ||
    channel.is_member !== true ||
    [
      channel.is_im,
      channel.is_mpim,
      channel.is_archived,
      channel.is_shared,
      channel.is_ext_shared,
      channel.is_org_shared,
      channel.is_pending_ext_shared,
    ].some((flag) => flag !== false)
  )
    return [];
  const validTime = (value) => typeof value === 'string' && /^[0-9]{10}[.][0-9]{6}$/.test(value);
  const accepted = [];
  for (const envelope of events) {
    const event = envelope?.event;
    if (
      envelope?.type !== 'event_callback' ||
      envelope.team_id !== team ||
      envelope.api_app_id !== 'ALABONLY' ||
      envelope.is_ext_shared_channel !== false ||
      typeof envelope.event_id !== 'string' ||
      !/^Ev[A-Za-z0-9]+$/.test(envelope.event_id) ||
      event?.type !== 'app_mention' ||
      !['ULABUSER', 'ULAB2', 'ULAB3', 'ULAB4', 'ULAB5', 'ULAB6'].includes(event.user) ||
      event.channel !== destination ||
      event.bot_id !== undefined ||
      event.subtype !== undefined ||
      !validTime(event.ts)
    )
      continue;
    const thread = event.thread_ts === undefined ? event.ts : event.thread_ts;
    if (!validTime(thread) || thread > event.ts) continue;
    let intent;
    if (thread === event.ts && event.text === '<@ULABBOT> 회의록 반영해줘') intent = 'preview';
    else if (event.text === '<@ULABBOT> 그 이유는?' && thread < event.ts) intent = 'why';
    else continue;
    accepted.push({ event_id: envelope.event_id, channel: destination, thread_ts: thread, intent });
  }
  return accepted;
}
