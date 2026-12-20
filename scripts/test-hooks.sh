#!/bin/sh
# Keep all test pushes inside a temporary directory.
set -eu
lab=$(mktemp -d)
git init --bare "$lab/remote.git"
git clone --no-local . "$lab/work"
cd "$lab/work"
git config user.name "Lab CI"
git config user.email "ci@example.invalid"
git config core.hooksPath .githooks
git switch -c test/123-hooks
npm ci --ignore-scripts
expect_failure() {
  if "$@"; then
    echo "Unexpected success: $1" >&2
    exit 1
  fi
}
echo "fixture" > hook-fixture.txt
git add hook-fixture.txt
expect_failure git commit -m 'test: missing issue'
git commit -m 'test: verify hooks (#123)'
expect_failure git push "$lab/remote.git" HEAD:refs/heads/test/123-hooks
node scripts/task.mjs verify 'Local hook test' node --test
git push "$lab/remote.git" HEAD:refs/heads/test/123-hooks
echo "changed" >> hook-fixture.txt
git add hook-fixture.txt
git commit -m 'test: invalidate proof (#123)'
expect_failure git push "$lab/remote.git" HEAD:refs/heads/test/123-hooks
# Seed main only on the disposable remote, with HEAD on a different ref.
git --git-dir="$lab/remote.git" symbolic-ref HEAD refs/heads/fixture
git --git-dir="$lab/remote.git" update-ref refs/heads/main "$(git rev-parse HEAD~1)"
expect_failure git push "$lab/remote.git" --delete main
git push "$lab/remote.git" --delete test/123-hooks
git --git-dir="$lab/remote.git" show-ref --verify refs/heads/main
expect_failure git --git-dir="$lab/remote.git" show-ref --verify --quiet refs/heads/test/123-hooks
echo "Verified push, missing/stale proof, commit format and branch deletion rules"
