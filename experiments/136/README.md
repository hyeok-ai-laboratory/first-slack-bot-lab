# #136 현재 승인 대상의 관찰 명령

SSH 명령에 대상 식별자 없이 status의 버전만 전달한다. 다른 범위의 수집 기록을 선택하거나 표본을 추가할 수 없다.

## 재현

저장소 루트에서 Node 24, PostgreSQL 17 서버 실행 파일, OpenSSH 클라이언트와 /usr/sbin/sshd를 사용할 수 있는 일반 사용자로 실행한다. 아래 명령은 실험의 로컬 SSH 도구만 main에서 추가한다.

```sh
set -eu
node --test test/observe-command.test.mjs test/receiver-monitor.test.mjs
out=$(mktemp -d)
trap 'rm -rf "$out"' EXIT
git archive HEAD | tar -xf - -C "$out"
git archive 2ddf09cb14b6877c51c4dbb40626f4d6b2bd3fff experiments/32 | tar -xf - -C "$out"
cd "$out"
npm ci --ignore-scripts
node experiments/136/ssh.mjs
```

## 결과와 한계

읽기 전용 트랜잭션으로 가상 공통 구간 86,400초와 86,385초를 구분했다. 미확인 쓰기가 기록되면 시간 조건을 인정하지 않았다.

첫 SSH 실험에서 임시 실행 경로가 pg 패키지를 찾지 못해 코드 1로 종료됐다. 모의 실행 파일과 같은 위치에 일회용 의존성 연결을 추가한 뒤 표본 1개, 공통 0초를 확인했다. 승인 대상을 바꾼 뒤 이전 번호를 거부하고 현재 범위의 수집 실패만 표시했다. 중지 버전 2와 수신 표본 수 1은 유지됐다.

SSH는 로컬 파이프를 사용하며 Docker와 psql은 인자를 확인한 뒤 pg로 일회용 DB에 전달한다. 시스템 SSH 설정과 외부 서비스는 건드리지 않는다. 가상 구간과 실서비스의 연속 관찰은 별개다.
