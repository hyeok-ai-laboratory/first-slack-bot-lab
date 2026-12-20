# #60 DB와 가상 봇의 관찰 구간 비교

DB의 매분 기록이 이어져도 Slack 연결이 끊기거나 전송 결과를 알 수 없는 경우가 있다. #26의 DB 판정을 보존하고 같은 시점의 소켓과 대기열을 확인하면 이 차이를 구분할 수 있는지 검증했다.

## 재현

Node.js 24.24.0, PostgreSQL 17.12 서버 도구, n8n CLI 2.50.16을 일반 사용자 환경에서 실행한다. 명령마다 새 임시 DB를 사용한다.

```sh
npm ci --ignore-scripts
node --test test/observation.test.mjs test/service-observation.test.mjs
node experiments/60/smoke.mjs
node experiments/60/schedule.mjs
```

[수동 조회와 예약 기록](../../workflows/service-observation.json)은 조회 결과로 상태, 시간과 건수만 돌려준다. 실행기가 가상 연결 상태를 주입하고 n8n의 예약 노드가 매분 DB 기록을 남긴다. 승인 응답과 쓰기는 #59에서 필요한 필드만 임시로 구성한다. 단일 대상과 단일 기록 주체를 가정한다.

## 판정

- 기록 시점에 같은 DB 기동 구간에서 최근 30초 안에 관찰한 소켓 상태가 필요하다. 미래·만료·미수집 값은 missing이다. 연결이 끊겼으면 offline이다.
- 응답이 불분명한 발송, 구버전 격리 또는 쓰기 진행 중인 건이 있으면 unconfirmed다. 정상 처리 중에도 잠시 나타날 수 있다. 조회의 pending 필드는 현재 건수이고, 미확인 표본은 다음 정상 기록 전까지 유지한다.
- 재시작, 연결 세대 교체, 시각 역행, 90초 초과 또는 분 누락 시 새 구간을 센다. clean_samples와 clean_seconds는 마지막 DB 기록까지의 구간이다. missing과 offline은 전체 이력의 표본 수다. DB가 끊긴 시간에는 표본 자체가 없다.
- DB와 서비스 표본이 모두 연속 24시간을 만족하면 sampled_24h다. 과거 기록에 소켓 정보가 없으면 뒤늦은 연결 확인으로 채우지 않는다.

## 관측과 한계

가상 시각으로 1,441개를 생성했다. 소켓 단절 10건, 마지막 미확인 발송 1건과 쓰기 1건에도 DB는 coverage_24h였다. 서비스는 unconfirmed였고 복구 후 1,440개 표본까지 collecting이었다. 1,441번째에 sampled_24h가 됐다. 중간 표본을 하나 지우자 다시 collecting이었다. 가상 입력에서 가설을 지지한다.

실제 로컬 n8n 수동 조회에서는 collecting, offline, unconfirmed, DB 재기동 후 restarted, 재수집 후 collecting 순서였다. 예약 검사는 첫 기록에 연결 단절을 주고 다음 기록 전에 복구한다. 두 번째 DB 기록에서 정상 구간은 한 건만 인정해야 한다.

표본 사이에 발생해 사라진 문제는 연결 세대 변경 등 흔적이 없으면 놓칠 수 있다. n8n 예약과 PostgreSQL은 직접 실행하고 소켓 신호는 모의한다. 가상 시각과 두 차례의 예약 실행은 실서비스 24시간 관찰로 인정하지 않는다. 실제 Slack·Notion 권한, 송수신과 비용은 별도로 확인해야 한다. 외부 모델 호출과 클라우드 배포는 없다.
