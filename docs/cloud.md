# 비공개 봇의 단일 VM 운영

## 다른 컴퓨터에서 수정과 테스트

저장소에서 현재 배포 SHA를 기준으로 별도 작업 트리를 만든다. 운영 디렉터리에서 브랜치를 전환하면 실행 중인 마운트가 바뀐다. 개발자는 Node.js 24와 Docker Compose v2만 필요하다.

```sh
npm ci --ignore-scripts
node scripts/cloud.mjs test
```

각 검증은 임의 이름의 전용 Compose 프로젝트와 가짜 서비스, 내부 네트워크, 임시 DB를 쓴다. 회의록 승인, 업무 등록과 상태 변경, 예약 전달을 검증한 후 해당 테스트 프로젝트와 볼륨만 제거한다. 실제 토큰은 개발 PC에 복사하지 않는다. 공개 PR은 GitHub Actions를 통과한 뒤 검토한다. 신뢰하지 않는 PR을 VM에서 실행하지 않는다.

## 배포 전에 비용 확인

자원 생성과 최초 복원 전부터 대상 프로젝트의 결제 자료로 신규 크레딧 잔액, 만료일, 자원별 무료 적용, 유료 전환 금지 및 종료 계획을 확인한다. 한국 시각 기준 월 10만 원과 미정산분을 뺀 잔액을 모두 지킨다. 확인하지 못한 값은 추정해서 채우지 않는다. 모델은 끄거나 무료 API로 한정한다. 확인 결과를 [비용 입력 형식](../experiments/163/README.md)에 맞춰 저장소 밖의 `$TOAST_HOME/credit.json`에 0600 권한으로 준비한다. 예시는 가상값이므로 운영에 사용하지 않는다.

`deploy`는 계획의 시작 시각부터 중지 시각 직전까지만 실행할 수 있다. 팀 설정을 열기 전, 기동 전과 연결 확인 과정에서 같은 입력인지 검사한다. 내용이 바뀌면 새로 검증한다. 기동 요청 후 검사 실패 시 n8n 중지를 요청한다. 비밀 파일 없이도 `pause`가 가능하다.

이 검사는 입력의 산술과 시각을 확인한다. 결제 자료의 진위, 수동 Docker 명령, 배포 종료 후의 실행이나 자동 재시작을 통제하지 않는다. 별도 종료 통제와 격리된 송수신 대상 검증이 없으면 배포하지 않는다. 실제 24시간 관찰은 배포 후 따로 기록한다.

## VM 준비와 최초 이전

비공개 테스트 전용 Linux VM 한 대에 Git, Docker Compose v2, Node.js 24를 설치한다. 별도 VPC에서 IAP SSH만 허용하고 앱과 DB 포트는 공개하지 않는다. SSH 경로는 `gcloud compute ssh VM --project PROJECT --zone ZONE --tunnel-through-iap`이다. VM 관리자는 Docker와 비밀 파일을 읽을 수 있으므로 신뢰한 관리자만 허용한다.

1. 전용 보관 경로에 TOAST_HOME을 지정한다. 저장소 밖에 0700 디렉터리를 만들고 기존 team.env와 toast-private.env를 SSH로 전송한다. 파일은 0600으로 제한한다. n8n 컨테이너가 읽는 team.env 소유자는 UID 1000으로 설정한다. 관리 명령은 해당 파일을 읽을 수 있는 계정으로 실행한다.
2. 고정 SHA 작업 트리에서 `npm ci --ignore-scripts` 후 TOAST_HOME을 지정한 상태로 위 test 명령을 실행한다. 승인한 커밋에만 검증 기록을 남긴다.
3. 기존 수신기를 멈추고 미발송, 미확인 쓰기 및 예약을 대조한다. 기존 DB에서 `pg_dump -Fc -U lab lab`로 덤프를 작성하고 SSH로 전송한다. 복구가 끝날 때까지 원본 볼륨을 보존한다. 호스트 재부팅 때 기존 수신기가 자동 시작하지 않도록 확인한다.
4. 새 VM에서 아래 명령으로 빈 DB에 한 번만 복원한다. 기존 DB를 덮어쓰지 않는다. 건수와 미확인 상태를 비교한 후 배포한다. n8n에는 저장소의 워크플로를 가져온다. 과거 n8n 실행 기록은 원래 볼륨에만 남는다.

```sh
export TEAM_FILE="$TOAST_HOME/team.env"
docker compose --env-file "$TOAST_HOME/toast-private.env" -p toast-private up -d --wait db
docker compose --env-file "$TOAST_HOME/toast-private.env" -p toast-private exec -T db pg_restore --exit-on-error --single-transaction --no-owner -U lab -d lab < "$TOAST_HOME/initial.dump"
node scripts/cloud.mjs deploy "$(git rev-parse HEAD)"
node scripts/cloud.mjs status
```

## 변경 및 복구

관리자는 배포를 한 번에 하나만 실행한다. SHA별 별도 디렉터리에서 test 후 deploy한다. 이후 배포는 수신기를 멈추고 PostgreSQL을 backups에 저장한다. 새 연결 세대가 관찰돼야 성공한다. 실패 시 수신기를 중단한 상태로 로그와 DB를 확인한다. `node scripts/cloud.mjs pause`로 수신기를 멈출 수 있다. 이전 SHA가 현재 스키마와 호환되면 해당 작업 트리에서 다시 검증 후 배포한다. 호환되지 않으면 별도 빈 DB에 백업을 복원하고 그 사이의 Slack 및 Notion 처리 결과와 대조한다. 이전 PC와 VM 수신기를 동시에 켜지 않는다.

인증 파일이 사라지거나 손상된 경우에도 Linux VM의 배포 작업 트리에서 TOAST_HOME을 지정하고 `node scripts/cloud.mjs pause`를 실행할 수 있다. Compose 설정 해석에는 임시 값을 쓰며 `toast-private` 프로젝트의 n8n에만 중지를 요청한다. Docker 오류가 나면 중지 여부를 직접 확인한다. 이 명령은 DB와 VM을 멈추지 않으므로 비용이 계속 발생할 수 있다.

비용은 VM, 디스크, 공인 주소, 네트워크 사용량과 환율을 포함해 확인한다. 크레딧 종료 전에 백업하고 갱신 여부를 결정한다. 자동 유료 전환은 하지 않는다. 백업과 인증값은 Git에 올리지 않는다.
