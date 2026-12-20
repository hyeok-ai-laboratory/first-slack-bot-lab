# 6인 비공개 채널에서 회의록 반영하기

## 팀원 사용법

관리자가 지정한 비공개 테스트 채널에 봇과 최대 6명을 초대한다. 채널 초대는 업무 제안 및 승인 권한을 준다. 다른 봇이나 게스트도 인원에 포함되므로 승인된 팀원만 초대한다. 워크스페이스 가입만으로는 권한이 생기지 않는다.

1. 새 메시지에서 Slack의 실제 봇 멘션을 선택하고 `@봇 회의록 반영해줘`를 보낸다.
2. 스레드의 업무명, 대기 → 진행, 확정 원문과 링크를 검토한다. `@봇 그 이유는?`으로 근거를 다시 볼 수 있다.
3. 요청자가 같은 스레드에서 30분 이내에 `@봇 승인` 또는 `@봇 반려`를 보낸다. 일반 텍스트와 타인의 승인은 허용하지 않는다.
4. 재조회 결과를 확인한다. 응답이 불명확하면 같은 스레드에 `@봇 결과`를 보낸다. 원문이나 업무가 바뀌었다면 새 메시지에서 다시 시작한다.

## 전용 테스트 환경 준비

Node.js 24, Docker Compose와 `npm ci --ignore-scripts`가 필요하다. 호스트 포트는 열지 않는다. 테스트용 Slack 앱에서 Socket Mode, Event Subscriptions의 app_mention을 켠다. 앱 수준 connections:write, 봇 app_mentions:read, groups:read, chat:write가 필요하다. 변경 후 재설치하고 비공개 채널에 봇을 초대한다. 다른 Socket Mode 소비자와 같은 앱을 공유하지 않는다.

Notion에 팀 자료와 분리한 테스트 DB를 준비한다. 두 행의 속성을 다음과 같이 설정하고 전용 통합에 읽기와 업무 편집만 허용한다. 상태는 선택형이나 상태 유형 대신 텍스트로 만든다.

| 행 제목     | 확정(체크박스) | 결정(텍스트) | 상태(텍스트) |
| ----------- | -------------- | ------------ | ------------ |
| 가상 회의록 | 체크           | A → 진행     |              |
| A           |                |              | 대기         |

`.local/team.env`를 본인만 읽을 수 있게 보관한다. 각 페이지 주소 끝의 페이지 ID를 사용한다. DB ID와 뷰 ID는 사용할 수 없다. 토큰을 채팅, 터미널 인자, Git에 남기지 않는다.

```dotenv
SLACK_APP_TOKEN=
SLACK_BOT_TOKEN=
SLACK_CHANNEL=
NOTION_TOKEN=
NOTION_NOTE=
NOTION_TASK=
```

`node team/lab.mjs live`로 전용 Compose 프로젝트를 시작한다. 이 명령은 외부 메시지 발송 및 승인 시 지정된 업무 변경을 활성화한다. `node team/lab.mjs live-logs`로 활성화 상태를 확인하고 `node team/lab.mjs stop-live`로 볼륨을 보존하며 중단한다. PC와 Docker가 실행 중이어야 한다. 자동 재시작 시 워크플로를 다시 가져온다. 로컬 비밀번호 파일과 볼륨을 한 쌍으로 보관한다.

## 격리 검증

```sh
node team/lab.mjs up
node team/lab.mjs logs
node team/lab.mjs test 1
node team/lab.mjs test 60
node team/lab.mjs down
```

n8n이 활성화된 뒤 실행한다. 별도 내부 네트워크에서 Slack 소켓과 두 API를 모의한다. 실제 n8n 노드와 PostgreSQL을 사용한다. 1회 검증은 반려·철회·다른 승인자·대상 변경을 포함한다. 60회 검증은 10초 간격으로 각 6명의 요청, 승인, 재승인을 보내며 모든 이벤트를 두 번 전달하고 PATCH 응답을 끊는다. 격리 환경은 대기 간격을 단축한다. down은 격리 볼륨만 삭제한다.

## 처리와 복구

```mermaid
sequenceDiagram
participant S as Slack
participant N as n8n
participant P as PostgreSQL
participant T as Notion
S->>N: Socket Mode 멘션
N->>P: 이벤트 ID 중복 제거 및 저장
N-->>S: 수신 확인
N->>S: 채널과 멤버 조회
N->>T: 확정 회의록과 업무 조회
N->>P: 요청자와 스레드별 제안 보관
N->>S: 근거와 변경 전후
S->>N: 같은 스레드에서 승인
N->>T: 두 페이지 재검증
alt 근거와 상태 일치
N->>P: 쓰기 시작 기록
N->>T: 상태 한 건 변경
N->>T: 응답 유실 시에도 재조회
N->>P: 확인 결과 기록
else 철회 또는 변경
N->>P: 제안 종료
end
N->>S: 스레드 결과
```

워크플로는 [team.json](team.json)과 team/nodes를 함께 배포한다. 승인에 필요한 제안은 proposal, 수신과 응답은 inbox에 보관한다. 최대 5회, 90초 간격으로 미완료 이벤트를 다시 확인한다. writing 상태는 다시 PATCH하지 않는다. 결과 조회로도 확인할 수 없으면 해당 업무의 추가 쓰기를 중단하고 관리자가 원문, 업무 이력과 제안을 대조한다. 미발송은 inbox의 sent가 비어 있는 행으로 확인한다. Slack 응답 유실 시 회신이 중복될 수 있다.

Notion 원격 조회와 쓰기 사이의 수동 변경을 원자적으로 차단하지 못한다. 재조회는 현재 상태만 확인하며 변경 주체를 증명하지 않는다. 한 개의 지정된 회의록과 한 업무만 지원한다. 결정은 정확히 업무명 → 대기/진행/완료 형식 한 줄이어야 한다. 별도 모델 호출은 없다. 기존 수동 실험용 가상 ID를 실사용 설정에 복사하지 않는다.
