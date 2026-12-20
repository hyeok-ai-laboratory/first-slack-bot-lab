# #27 가상 Notion 페이지 이동

페이지 ID가 같아도 지정한 테스트 데이터 소스 밖에 있는 응답은 거부해야 한다. 비교군은 두 페이지 ID만 정규화해 검사한다. 실험군은 고정한 네 식별자와 두 응답의 소속 및 활성 상태를 모두 확인한다.

## 재현

Node.js 24.24.0과 n8n CLI 2.50.16에서 일반 사용자로 실행한다.

```sh
npm ci --ignore-scripts
node experiments/27/build.mjs
node --test test/notion-boundary.test.mjs
node experiments/27/smoke.mjs
```

## 관측과 결론

첫 실행 시 정규화 함수와 워크플로 ID의 이름이 겹쳐 가져오기 전 실패했다. 함수명을 바꾸고 일회용 SQLite에서 실행했다.

- 가상 응답 9건 모두 페이지 ID가 일치했다. 소속과 활성 상태까지 대조한 결과 정상과 UUID 표기 차이 2건만 통과했다.
- 데이터 소스 변경, DB 변경, 부모 누락, 보관, 휴지통, 부모 유형 변경, 두 페이지의 동시 이동 7건을 차단했다. 서로 같은 부모만 확인하면 마지막 경우를 놓친다.
- 별도 비교로 #22의 e47de33에서 team/policy.mjs의 snapshot을 가상 회의록과 업무로 호출했다. 정상 응답의 업무 부모만 다른 데이터 소스, 다른 DB, 부모 누락으로 바꿔도 모두 값이 반환됐다. 이 비교는 해당 함수에 한정하며 실제 승인이나 쓰기 성공을 의미하지 않는다.

가설을 지지한다. [Notion 부모 객체](https://developers.notion.com/reference/parent-object)의 data_source_id 유형과 database_id를 모두 요구한다. 두 키 중 하나가 없는 응답은 지원하지 않는다. #22의 실행 경로는 변경하지 않았다. 원격 쓰기 직전 재조회와 쓰기 사이의 변경은 보장하지 않는다.
