# 승인 쓰기 상태와 수신기 연결

첫 시작은 중지 상태다. 상태 확인, 중지와 재개는 승인 검토가 사용 중인 잠금을 기준으로 동작한다. 중지된 동안 수신한 명령과 재개 전에 생성된 승인을 처리하지 않는다. 같은 대상에서 재시작하면 상태가 유지되고 다른 대상으로 바꾸거나 복귀하면 새 번호로 중지된다.

## 재현

Node.js 24, PostgreSQL 17.12 서버, n8n 2.50.16, OpenSSH 10.0p2가 필요하다. 현재 브랜치는 #109에 이어지는 기능 분기다. 로컬 수신기 실행에 필요한 실험 도구 세 개만 검증한 main에서 가져온다.

```sh
set -eu
npm ci --ignore-scripts
node --test test/write-control.test.mjs
out=$(mktemp -d)
trap 'rm -rf "$out"' EXIT
git archive HEAD | tar -xf - -C "$out"
git archive ac01711f944138f1386062ec3d631cb21b37cee1 experiments/32 experiments/64 experiments/74 | tar -xf - -C "$out"
cd "$out"
npm ci --ignore-scripts
node experiments/122/smoke.mjs
```

## 범위와 관측

로컬 파이프로 실행한 OpenSSH에 보낸 명령이 실제 관리 프로그램으로 전달된다. 임시 경로에는 모의 Docker 실행 파일만 둔다. 이 어댑터는 Compose와 psql 인자를 확인하고 전달받은 SQL을 로컬 PostgreSQL의 임시 DB에서 pg로 실행한다. Docker와 psql 자체는 검증하지 않았다. 어댑터 처음 실행 시 Node가 Compose의 환경 파일 옵션을 해석해 시작하지 못했다. Node 실행 옵션의 끝을 명시해 해결했다.

n8n 모의 수신기에만 보호 기능을 켜서 승인 두 종류를 재현했다. 최초 중지에서 변경 0건, 재기동 뒤 paused 3, 트리거 중단 시 등록 0건, 정상 승인 뒤 회의록 반영과 일반 업무 생성 각 1건이었다. 명령 12개를 두 번씩 보내 수신 확인 24건과 지정 스레드 답변 12건을 확인했다. 외부 메시지와 실서비스 쓰기는 없다.

운영자가 명령 응답을 받지 못하면 상태를 다시 확인한다. 외부 쓰기와 DB가 별개이므로 중지 전에 출발한 요청은 나중에 반영될 수 있다. 실제 환경의 시간 차이, 호스트 인증과 권한, 원격 컨테이너 및 네트워크 복구는 별도 검증 대상이다.
