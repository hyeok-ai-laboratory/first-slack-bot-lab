import { format, resolveConfig } from 'prettier';
import { writeFileSync } from 'node:fs';
import { request, progress } from './progress.mjs';
import { samples } from './sample.mjs';
const start = '수동 실험 시작';
const sample = '조회 요청과 가상 응답 준비';
const filter = '업무와 이슈 및 프로젝트 연결 대조';
const flow = {
  name: '업무와 GitHub 진행 상태 대조',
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
        jsCode: `${request}\n${samples}\nreturn samples().map(row=>({json:{request:request(),...row}}));`,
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
        jsCode: `${progress}\nreturn $input.all().map(({json})=>({json:progress(json.page,json.github)}));`,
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
          '### 가상 조회 전용\n요청은 전송하지 않습니다. 연결이 불확실하거나 결과가 일부만 도착하면 상태를 숨깁니다. PR 병합만으로 업무 완료를 추정하지 않습니다.',
      },
    },
  ],
  connections: {
    [start]: { main: [[{ node: sample, type: 'main', index: 0 }]] },
    [sample]: { main: [[{ node: filter, type: 'main', index: 0 }]] },
  },
};
const path = new URL('../../workflows/linked-progress.json', import.meta.url);
writeFileSync(
  path,
  await format(JSON.stringify(flow), { ...(await resolveConfig(path)), parser: 'json' }),
);
