import { writeFileSync } from 'node:fs';
import { fixtures, selectMentions } from './mention.mjs';
const start = '수동 수신 실험 시작';
const make = '가상 멘션과 채널 정보 준비';
const filter = '비공개 채널과 발신자 확인';
const save = '중복을 제외하고 수신함에 등록';
const pgQuery = `with received as (
  insert into lab10.inbox (event_id, channel, thread_ts, intent)
  select event_id, channel, thread_ts, intent
  from jsonb_to_recordset($1::jsonb) as e(event_id text, channel text, thread_ts text, intent text)
  order by event_id
  on conflict (event_id) do nothing returning event_id
) select count(*)::integer as inserted from received`;
const flow = {
  name: '비공개 채널 멘션 수신 실험',
  active: false,
  settings: { executionOrder: 'v1' },
  nodes: [
    {
      id: 'start',
      name: start,
      type: 'n8n-nodes-base.manualTrigger',
      typeVersion: 1,
      position: [0, 0],
      parameters: {},
    },
    {
      id: 'sample',
      name: make,
      type: 'n8n-nodes-base.code',
      typeVersion: 2,
      position: [250, 0],
      parameters: {
        mode: 'runOnceForAllItems',
        jsCode: `${fixtures}\nreturn [{json:fixtures()}];`,
      },
    },
    {
      id: 'filter',
      name: filter,
      type: 'n8n-nodes-base.code',
      typeVersion: 2,
      position: [510, 0],
      parameters: {
        mode: 'runOnceForAllItems',
        jsCode: `${selectMentions}\nconst [{json},...rest]=$input.all();\nif(rest.length) throw new Error('단일 묶음 필요');\nreturn [{json:{events:selectMentions(json.channel,json.events)}}];`,
      },
    },
    {
      id: 'save',
      name: save,
      type: 'n8n-nodes-base.postgres',
      typeVersion: 2.9,
      position: [790, 0],
      parameters: {
        resource: 'database',
        operation: 'executeQuery',
        query: pgQuery,
        options: { queryReplacement: '={{ [JSON.stringify($json.events)] }}' },
      },
    },
    {
      id: 'why',
      name: '실험 범위',
      type: 'n8n-nodes-base.stickyNote',
      typeVersion: 1,
      position: [180, -210],
      parameters: {
        width: 780,
        height: 160,
        content:
          '### 외부 연결 없는 수신 실험\n가상 입력만 분류합니다. 허용된 채널과 사용자를 모두 확인한 뒤 수신함의 이벤트 키로 재전송을 제거합니다. 승인과 실제 메시지 전송은 하지 않습니다.',
      },
    },
  ],
  connections: {},
};
for (const [from, to] of [
  [start, make],
  [make, filter],
  [filter, save],
])
  flow.connections[from] = { main: [[{ node: to, type: 'main', index: 0 }]] };
writeFileSync(
  new URL('../../workflows/private-mention.json', import.meta.url),
  JSON.stringify(flow, null, 2) + '\n',
);
