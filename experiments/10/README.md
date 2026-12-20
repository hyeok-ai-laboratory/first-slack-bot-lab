# #10 테스트 채널 수신 대상과 재전송

동일한 가상 멘션 11건을 유형만 확인하는 비교군과 대상·명령을 확인하는 실험군에 넣었다. 성공 조건은 지정된 최상위 요청과 스레드 후속 질문만 한 건씩 보존하고 재실행으로 생기는 새 행이 없는 것이다.

## 재현

Linux 일반 사용자 환경에서 Node.js 24.24.0, PostgreSQL 17.12와 n8n 2.50.16으로 확인했다. PostgreSQL 서버 도구와 n8n CLI가 PATH에 있어야 한다. 서버 도구가 없으면 DB 테스트는 생략되고 CLI 실험은 실패한다.

```sh
npm ci --ignore-scripts
node --test test/private-mention.test.mjs
node experiments/10/smoke.mjs
```

[비활성 워크플로](../../workflows/private-mention.md)는 일회용 DB에서 실행한다. 입력과 필터를 바꿀 때는 mention.mjs를 편집하고 저장소 루트에서 `node experiments/10/build.mjs`와 `npm run format`을 실행한다.

## 관측 결과

유형만 보면 11건이 통과한다. 실험군은 다른 팀·앱, 외부 공유, 다른 사용자·채널, 봇, DM, 승인 문구를 제외했다. 정상 2건과 재전송 1건이 DB로 전달됐다. 최초 n8n 실행에서 2건이 같은 스레드로 기록됐고 두 번째 실행에서 0건이 추가됐다. PostgreSQL 동시 요청 6개와 재시작 후 재처리에서도 최종 2건이 유지됐다.

공개·보관·공유 채널과 필수 채널 정보 누락은 별도 검증했다. 고정된 데이터에서 가설을 지지한다. Slack의 실제 서명, 스레드 답변, 사용자 승인이나 전송 실패 복구는 검증하지 않았다.
