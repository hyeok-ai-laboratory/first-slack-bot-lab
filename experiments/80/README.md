# 업무 브리핑 검증

Node.js 24.24.0, PostgreSQL 17.12, n8n 2.50.16에서 실행한다. 이 기능은 #77에서 분기했다. 임시 수신기 도구는 main의 #81을 사용한다. 아래 결합 검사는 가상 데이터와 루프백 모의 API로만 실행한다.

```sh
npm ci --ignore-scripts
node --test test/task-briefing.test.mjs
(
  set -eu
  tree=$(git merge-tree --write-tree HEAD 5d8a3a34afbf6042539adc7b52b832327e96fbf7)
  dir=$(mktemp -d)
  trap 'rm -rf -- "$dir"' EXIT
  git archive "$tree" | tar -x -C "$dir"
  cd "$dir"
  npm ci --ignore-scripts
  node experiments/80/smoke.mjs
)
```

실제 로컬 n8n에서 가상 브리핑을 여섯 차례 요청했다. 빈 목록, 승인 결과 미확인, 재조회 후 대기, 변경 후 진행, DB 소속 오류, 복구 후 진행 순이었다. 등록과 수정 두 건을 각각 승인했다. 명령을 중복 전달해 총 11개 명령에서 원 스레드에만 11건 회신했다. 업무 쓰기는 승인한 두 건이며 브리핑으로 생긴 예약은 없었다.

일반 회귀는 중복 페이지와 불완전한 목록, 전체 완료, 링크 개수 제한, 준비한 집계의 발송 직전 변경과 처리 중 쓰기를 대조한다. 페이지 소속과 상태는 회신 직전에도 확인하지만 최종 조회와 Slack 발송 사이의 외부 편집은 막을 수 없다. 온라인 Notion·Slack과 비용은 별도 검증한다.
