import { writeFileSync } from 'node:fs';
import { fixture, evaluateBatch } from './scenario.mjs';
const start = '수동 실험 시작';
const sample = '가상 업무와 회의록 준비';
const filter = '근거 대조 및 충돌 분류';
const flow = {
  name: '확정 회의록 변경 제안 실험',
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
      parameters: { mode: 'runOnceForAllItems', jsCode: `${fixture}\nreturn [{json:fixture()}];` },
    },
    {
      id: 'filter',
      name: filter,
      type: 'n8n-nodes-base.code',
      typeVersion: 2,
      position: [540, 0],
      parameters: {
        mode: 'runOnceForAllItems',
        jsCode: `${evaluateBatch}\nconst items = $input.all();\nif (items.length !== 1) throw new Error('단일 묶음 필요');\nreturn [{json:{outcomes:evaluateBatch(items[0].json)}}];`,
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
          '### 승인 전 미리보기\n가상 데이터만 생성합니다. 원문과 버전이 일치하는 결정을 업무별로 모아 상충하는 상태를 분리합니다. 결과를 전송하거나 저장하지 않습니다.',
      },
    },
  ],
  connections: {
    [start]: { main: [[{ node: sample, type: 'main', index: 0 }]] },
    [sample]: { main: [[{ node: filter, type: 'main', index: 0 }]] },
  },
};
writeFileSync(
  new URL('../../workflows/meeting-evidence.json', import.meta.url),
  JSON.stringify(flow, null, 2) + '\n',
);
