import { format, resolveConfig } from 'prettier';
import { writeFileSync } from 'node:fs';
import { inScope, pinned, samples } from './boundary.mjs';
const start = '수동 실험 시작';
const sample = '가상 회의록과 업무 페이지 준비';
const filter = '두 페이지의 격리 DB 소속 확인';
const flow = {
  name: 'Notion 페이지 이동 검사',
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
      name: sample,
      type: 'n8n-nodes-base.code',
      typeVersion: 2,
      position: [260, 0],
      parameters: {
        mode: 'runOnceForAllItems',
        jsCode: `${pinned}\n${samples}\nreturn samples(pinned()).map(json=>({json}));`,
      },
    },
    {
      id: 'filter',
      name: filter,
      type: 'n8n-nodes-base.code',
      typeVersion: 2,
      position: [540, 0],
      parameters: {
        mode: 'runOnceForAllItems',
        jsCode: `${pinned}\n${inScope}\nconst config=pinned();\nreturn $input.all().map(({json})=>({json:{inScope:inScope(json.note,json.task,config)}}));`,
      },
    },
    {
      id: 'why',
      name: '실험 범위',
      type: 'n8n-nodes-base.stickyNote',
      typeVersion: 1,
      position: [180, -220],
      parameters: {
        width: 620,
        height: 160,
        content:
          '### 대상 격리만 검사\n지정된 DB와 데이터 소스에 두 페이지가 모두 속할 때만 true입니다. 승인을 의미하지 않으며 외부 쓰기는 없습니다.',
      },
    },
  ],
  connections: {
    [start]: { main: [[{ node: sample, type: 'main', index: 0 }]] },
    [sample]: { main: [[{ node: filter, type: 'main', index: 0 }]] },
  },
};
const path = new URL('../../workflows/notion-boundary.json', import.meta.url);
writeFileSync(
  path,
  await format(JSON.stringify(flow), { ...(await resolveConfig(path)), parser: 'json' }),
);
