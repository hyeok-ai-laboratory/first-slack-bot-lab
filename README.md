# First Slack Bot Lab

n8n을 진입점으로 Slack 멘션과 정기 실행을 실험한다. [6인 비공개 채널 설정 및 검증](workflows/team.md)에서 회의록 한 건과 업무 한 건을 연결한다. 외부 연동 여부와 격리 검증 결과를 구분한다.

## 개발 시작

Node.js 24, Git, 인증된 GitHub CLI, [Gitleaks 8.30.1](https://github.com/gitleaks/gitleaks/releases/tag/v8.30.1)을 준비한다. Gitleaks는 PATH 또는 저장소의 `.tools/`에 설치한다. Windows에서도 Git Bash로 훅을 실행할 수 있다.

```sh
npm ci --ignore-scripts
npm run setup
npm run check
```

setup은 이 저장소의 core.hooksPath만 변경한다. 해제하려면 `git config --local --unset core.hooksPath`를 실행한다.

## 이슈부터 PR까지

1. [이슈 양식](https://github.com/hyeok-ai-laboratory/first-slack-bot-lab/issues/new/choose)에서 exp, feat, fix, refactor, infra, docs, test, chore 중 하나를 고른다. 제목 접두사를 유지한다.
2. 예를 들어 12번 실험이면 아래 명령으로 최신 main에서 브랜치를 시작한다.

```sh
npm run task -- start exp 12-meeting-notes
npm run format
git add -p  # 새 파일은 경로를 지정해 별도로 추가
git commit -m "exp: 회의록 추출 기준 검증 (#12)"
```

3. 실행 결과를 확인한 다음 같은 시나리오를 검증 명령으로 재실행한다. 아래는 개발 도구 자체를 바꿨을 때의 예다. 봇 변경은 해당 워크플로의 실제 실행 명령을 사용한다.

```sh
npm run task -- verify "8개 유형과 누락된 증거 차단 확인" node --test
git rev-parse --git-path lab-pr.md
```

4. 출력된 로컬 PR 초안을 편집한다. 실행 결과, 재현 절차, 실패와 한계를 적고 SHA를 유지한다. `npm run task -- submit`은 검증 후 push하고 PR을 연다. 기존 PR에 커밋을 추가하면 다시 verify한 뒤 push하고 `gh pr edit --body-file "$(git rev-parse --git-path lab-pr.md)"`로 증거를 갱신한다.
5. `gh pr checks --watch`로 CI를 확인하고 Codex 리뷰의 지적을 재현한다. 자동 병합은 하지 않는다.

## 검증 범위

커밋 시 스테이징된 포맷과 비밀값을 검사한다. Push 시 현재 브랜치와 검증한 커밋을 비교하고 테스트를 재실행한다. CI는 PR 양식과 SHA, 포맷, 테스트, Git 이력을 확인한다. SHA만으로 실제 외부 서비스의 동작을 증명할 수 없으므로 검토자는 실행 로그도 확인한다.

## 운영 경계

- 공개 저장소에는 가상 입력만 커밋한다. 인증정보, 실제 회의록, 개인 식별자와 실행 데이터는 제외한다.
- [워크플로 작성 규칙](workflows/README.md)을 따른다. 실험 결과는 [기록 양식](experiments/README.md)에 맞춰 남긴다.
- Slack과 Notion은 테스트 채널과 실험 DB에서만 검증한다. 팀 데이터 변경은 승인 후 실행한다.
- 무료 LLM 한도가 소진되면 대기한다. GCP 배포와 유료 서비스 사용은 이 저장소 초기화에 포함되지 않는다.
