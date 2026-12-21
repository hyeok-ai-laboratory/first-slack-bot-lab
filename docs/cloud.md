# 비공개 봇의 단일 VM 운영

## 다른 컴퓨터에서 수정과 테스트

저장소에서 현재 배포 SHA를 기준으로 별도 작업 트리를 만든다. 운영 디렉터리에서 브랜치를 전환하면 실행 중인 마운트가 바뀐다. 개발자는 Node.js 24와 Docker Compose v2만 필요하다.

```sh
npm ci --ignore-scripts
node scripts/cloud.mjs test
```

각 검증은 임의 이름의 전용 Compose 프로젝트와 가짜 서비스, 내부 네트워크, 임시 DB를 쓴다. 회의록 승인, 업무 등록과 상태 변경, 예약 전달을 검증한 후 해당 테스트 프로젝트와 볼륨만 제거한다. 실제 토큰은 개발 PC에 복사하지 않는다. 공개 PR은 GitHub Actions를 통과한 뒤 검토한다. 신뢰하지 않는 PR을 VM에서 실행하지 않는다.

## 다른 PC와 새 Codex 세션

Slack 사용에는 SSH가 필요 없다. 코드 수정과 격리 테스트는 GitHub 저장소만으로 시작할 수 있다. 배포 상태 확인은 VM 관리 권한이 있는 계정으로 수행한다. 다른 PC에 기존 개인 키, 브라우저 프로필, 토큰 또는 클라우드 설정 폴더를 복사하지 않는다.

1. 관리자가 전달한 프로젝트, 영역, VM 이름과 서버 키 지문을 확인한다. 브라우저의 Cloud Shell이나 로컬 Google Cloud CLI에서 본인 계정을 사용한다. 로컬에서는 먼저 `gcloud auth login`으로 로그인한다. GitHub는 별도로 `gh auth status`를 확인한다.
2. 아래에서 PROJECT, ZONE, VM에 전달받은 값만 넣는다. SSH 명령은 새 키를 만들고 공개 키를 등록할 수 있다. 처음에는 터미널에서 직접 실행해 로그인과 지문 확인을 마친다. VM 내부에서 `sudo` 가능한 관리자만 상태를 확인한다.

```sh
gcloud auth list --filter=status:ACTIVE
gcloud compute instances describe "$VM" --project="$PROJECT" --zone="$ZONE" --format='value(status)'
gcloud compute ssh "toastadmin@$VM" --project="$PROJECT" --zone="$ZONE" --tunnel-through-iap
```

3. VM에서 아래 명령을 실행한다. 배포 커밋과 연결 상태, 활성 예약 수를 확인한다. 새 PC에 신뢰한 이 브랜치가 있으면 같은 검사를 담은 scripts/remote-status.sh를 SSH 표준 입력으로 전달해도 된다.

```sh
cd "/srv/toast/releases/$(sudo cat /srv/toast/private/release)"
sudo env TOAST_HOME=/srv/toast/private node scripts/cloud.mjs status
```

4. 개발 PC의 새 clone에서 `git fetch origin` 후 표시된 배포 SHA와 main, 열린 PR을 비교한다. 배포 기능이 아직 main에 없으면 이슈를 만들고 README의 task start 직후, 새 커밋이 없는 해당 작업 브랜치에서만 `git rebase --onto "$DEPLOYED_SHA" HEAD`로 시작점을 정한다. 기존 작업 브랜치에는 실행하지 않는다. 기반 PR을 명시하고 실제 배포 디렉터리는 편집하지 않는다. 로컬 가상 테스트는 `npm ci --ignore-scripts`와 `node scripts/cloud.mjs test`로 실행한다.

권한 오류는 순서대로 좁힌다. 인스턴스 조회 실패는 활성 계정과 프로젝트 및 영역, IAP 거부는 터널 권한과 네트워크, publickey 오류는 해당 PC의 공개 키 등록과 VM 사용자, sudo 오류는 OS 관리 권한을 확인한다. `gcloud compute ssh`에 `--troubleshoot`를 추가해 진단한다. 공개 SSH 포트를 열거나 다른 사람에게 소유자 권한을 부여하지 않는다. 웹 채팅에서 로컬 CLI를 사용할 수 없다면 Cloud Shell에서 상태만 확인하고 민감한 내용을 제외해 전달한다.

## 리전 이전

수신기를 먼저 멈추고 DB 덤프와 예약, 미처리 이벤트, 미확인 쓰기, 배포 커밋을 확인한다. DB와 원본 VM을 정지한 상태에서 디스크 스냅샷을 만들고 대상 리전의 비공개 네트워크에서 복원한다. 기존 VM은 정지 상태로 보존한다. 백업과 서버 지문을 대조하고 DB를 먼저 시작한다. 상태가 일치하면 수신기 하나만 시작하고 실제 재연결과 다음 수집을 확인한다. 전환 뒤 쓰기가 발생하면 최신 DB를 보존하고 이력을 대조한 뒤 복구한다. 정지한 원본 디스크와 스냅샷도 과금될 수 있다.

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

비용은 VM, 디스크, 공인 주소, 네트워크 사용량과 환율을 포함해 확인한다. 크레딧 종료 전에 백업하고 갱신 여부를 결정한다. 자동 유료 전환은 하지 않는다. 백업과 인증값은 Git에 올리지 않는다.
