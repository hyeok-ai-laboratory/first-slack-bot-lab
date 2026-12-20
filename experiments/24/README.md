# #24 업무와 진행 상태 대조

가상 Notion 업무 하나에 고정한 GitHub 이슈, PR, 프로젝트를 연결한다. 번호만 보는 비교군과 페이지 소속, 저장소, 객체 ID, PR이 닫는 이슈 목록과 프로젝트 항목을 확인하는 경로를 비교한다. 미확인 응답에 상태가 한 건이라도 포함되면 실패다.

## 재현

Node.js 24.24.0과 n8n CLI 2.50.16을 사용한다. 일반 사용자로 빈 임시 SQLite에 비활성 워크플로를 가져온다.

```sh
npm ci --ignore-scripts
node experiments/24/build.mjs
node --test test/linked-progress.test.mjs
node experiments/24/smoke.mjs
```

## 관측과 한계

번호가 일치한 8건 중 7건은 다른 저장소, 닫는 이슈 불일치, 다른 보드, 다음 페이지 존재, GraphQL 오류, 휴지통, 다른 데이터 소스였다. 대조 후 1건만 연결하고 7건은 unknown만 반환해 가설을 지지했다. 정상 업무는 진행, 이슈는 OPEN, PR은 MERGED, 보드는 대기였다.

실험은 가상 매핑 한 쌍과 선택 필드만 지원한다. GraphQL 요청은 구성만 하고 보내지 않는다. 실제 권한, API 스키마 호환성, 데이터 최신성, 서비스 간 일관성은 검증하지 않았다. 실제 연결 시에는 권한이 제한된 응답에서 일부 항목이 보이지 않을 수 있다.
