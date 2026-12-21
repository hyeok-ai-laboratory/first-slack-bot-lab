# 최신 인용문과 발송 후보 검증

#54의 발송 검사는 이전 수신기의 문구를 정확히 대조한다. #109의 단일 출처 인용은 수정 시각과 사유 미확인 안내를 덧붙이며 두 출처인 경우 대조 링크와 시각도 포함한다. 이전 검사에 모의 접수 채널만 채워 실행하니 검색은 성공했지만 새 후보 3건이 모두 제외됐다.

실험 소유자가 발송 후보를 만들기 전에 형식을 지정한다. 질문자가 형식을 정하거나 응답 일부만 일치해도 통과할 수 없게 했다. 두 출처를 사용할 때는 두 번째 문서의 지정 버전이 현재 인용 가능하고 첫 번째 결정과 일치해야 한다. 대조 시각은 제안, 회신 및 설정에서 같아야 한다. 두 문서의 업무 연결은 #106의 가상 설정을 사용한다.

## 재현

Node.js 24, PostgreSQL 17.12 서버 도구, n8n 2.50.16이 필요하다. 해당 실험 커밋과 두 수신기 커밋이 있는 저장소에서 실행한다. 각 실행은 새 DB를 사용한다.

```sh
set -eu
out=$(mktemp -d)
trap 'rm -rf "$out"' EXIT
git archive HEAD | tar -xf - -C "$out"
git archive 87acfbb0333b50d88f119dbb54ba1850922911a4 team | tar -xf - -C "$out"
(
  cd "$out"
  npm ci --ignore-scripts
  node --test test/citation-dispatch.test.mjs test/paired-citation.test.mjs
  node experiments/54/team-smoke.mjs single
  node experiments/54/team-smoke.mjs paired
)
rm -rf "$out/team"
git archive 48b0d94ddb527e96baa0c63e3f2aae341ba4c43f team | tar -xf - -C "$out"
(cd "$out" && node experiments/54/team-smoke.mjs legacy)
```

## 판정

검사 전에는 재수집 전의 응답 한 건이 발송됐다. 검사를 적용한 이중 출처 실험에서는 정상 후보 3건이 조회됐고 같은 후보를 여섯 번 동시에 발송해 한 번만 접수됐다. 재수집 전 응답, 철회 후 응답 및 반려된 스레드의 추가 발송은 모두 0건이었다. 별도 DB 테스트에서 대조 페이지, 버전, 시각, 형식과 문구를 바꾸거나 상충하는 결정을 수집하면 선점이 거부됐다.

가상 벡터를 사용하며 두 번째 문서는 첫 번째 문서의 결정을 대조하는 용도다. n8n은 후보 번호를 조회하고 모의 수신기가 스레드 전송을 맡는다. 외부 API와 실제 팀 자료를 사용하지 않는다. #54와 마찬가지로 거부된 선점 3건의 재시도 종료는 이 실험에서 처리하지 않는다.
