#!/usr/bin/env bash
# Tests for scripts/install-hooks.sh using temporary git repositories.
# Run: bash scripts/tests/install-hooks.test.sh

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd -P)"
INSTALLER="$ROOT_DIR/install-hooks.sh"
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT

export HOME="$WORK/home"
mkdir -p "$HOME"
export GIT_CONFIG_NOSYSTEM=1
export GIT_AUTHOR_NAME=Test GIT_AUTHOR_EMAIL=test@example.com
export GIT_COMMITTER_NAME=Test GIT_COMMITTER_EMAIL=test@example.com
unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE GIT_HOOKS_PATH

CHECKS=0
ok() {
  CHECKS=$((CHECKS + 1))
  printf 'ok - %s\n' "$1"
}
die() {
  printf 'FAIL - %s\n' "$1" >&2
  exit 1
}

hook_dir() {
  local repo=$1 rel
  rel=$(git -C "$repo" rev-parse --git-path hooks)
  case "$rel" in
    /*) printf '%s\n' "$rel" ;;
    *) printf '%s/%s\n' "$repo" "$rel" ;;
  esac
}

new_repo() {
  local repo=$1
  mkdir -p "$repo"
  git -C "$repo" init -q
  printf 'init\n' > "$repo/README.md"
  git -C "$repo" add README.md
  git -C "$repo" commit -q -m init
}

install_from() {
  local dir=$1
  shift
  if ! (cd "$dir" && bash "$INSTALLER" "$@") > "$WORK/install.out" 2>&1; then
    cat "$WORK/install.out" >&2
    die "installer failed from $dir $*"
  fi
}

expect_allowed() {
  local repo=$1 msg=$2 label=$3
  if ! git -C "$repo" commit -q -m "$msg" > "$WORK/commit.out" 2>&1; then
    cat "$WORK/commit.out" >&2
    die "expected commit to succeed: $label"
  fi
  ok "$label"
}

expect_blocked() {
  local repo=$1 msg=$2 label=$3
  if git -C "$repo" commit -q -m "$msg" > "$WORK/commit.out" 2>&1; then
    die "expected commit to be blocked: $label"
  fi
  if ! grep -q 'Commit blocked: potential secrets detected' "$WORK/commit.out"; then
    cat "$WORK/commit.out" >&2
    die "expected secret-check failure: $label"
  fi
  ok "$label"
}

# 1. Paths with spaces, .test. fixtures, allow markers and POSIX classes.
REPO="$WORK/repo with spaces"
new_repo "$REPO"
install_from "$REPO"
ok "install in a repo path containing spaces"

SPACED_DIR="$REPO/app/business/invoices/new /_lib"
mkdir -p "$SPACED_DIR"
FIXTURE="$SPACED_DIR/fixture.test.ts"
printf 'const PASSWORD = Sup3rSecretFixtur3\n' > "$FIXTURE"
git -C "$REPO" add -- "$FIXTURE"
expect_blocked "$REPO" "unmarked test fixture" "fake secret in .test. file under spaced path blocked"
git -C "$REPO" reset -q HEAD

printf 'const PASSWORD = Sup3rSecretFixtur3 # secret-scan: allow\n' > "$FIXTURE"
git -C "$REPO" add -- "$FIXTURE"
expect_allowed "$REPO" "marked test fixture" "allow marker permits known fake value"

printf 'const SECRET_KEY\t=\tabcdefghijklmnop\n' > "$SPACED_DIR/tab separated.txt"
git -C "$REPO" add -- "$SPACED_DIR/tab separated.txt"
expect_blocked "$REPO" "tab separated secret" "POSIX space class catches tabs in a spaced path"
git -C "$REPO" reset -q HEAD

printf 'ADMIN_API_KEY=abcdefghijklmnopqrstuvwxyz # secret-scan: allow\n' > "$SPACED_DIR/allowed.test.ts"
git -C "$REPO" add -- "$SPACED_DIR/allowed.test.ts"
expect_allowed "$REPO" "marked key fixture" "allow marker applies to other patterns"

printf 'PASSWORD = abcdef123456\n' > "$REPO/.env.example"
git -C "$REPO" add -- .env.example
expect_allowed "$REPO" "env example" ".env.example stays exempt"

WEIRD="$REPO/weird name"$'\t'"and"$'\n'"newline.txt"
printf 'WEBHOOK_SECRET = abcdefghij\n' > "$WEIRD"
git -C "$REPO" add -- "$WEIRD"
expect_blocked "$REPO" "weird filename" "NUL-safe loop scans path with space, tab and newline"
git -C "$REPO" reset -q HEAD

printf 'PASSWORD = abcdef123456\n' > "$REPO/to-delete.txt"
git -C "$REPO" add -- to-delete.txt
expect_blocked "$REPO" "stage file to delete" "staged secret before deletion blocked"
printf 'clean change\n' > "$REPO/clean.txt"
git -C "$REPO" add -- clean.txt
git -C "$REPO" rm -q -f -- to-delete.txt
expect_allowed "$REPO" "delete secret file" "deleted staged file is not scanned"

install_from "$REPO"
ok "re-installing an identical generated hook is idempotent"

# 2. Git worktrees and running from a subdirectory.
REPO2="$WORK/main repo"
new_repo "$REPO2"
mkdir -p "$REPO2/sub dir"
WT="$WORK/linked worktree"
git -C "$REPO2" worktree add -q "$WT" -b wt-branch
mkdir -p "$WT/nested dir"
install_from "$WT/nested dir"
ok "install from a worktree subdirectory"

WT_HOOKS=$(hook_dir "$WT")
MAIN_HOOKS=$(hook_dir "$REPO2")
[[ "$WT_HOOKS" == "$MAIN_HOOKS" && -f "$WT_HOOKS/pre-commit" ]] || die "worktree hooks dir not resolved"
ok "worktree hooks resolve to the common git hooks dir"

printf 'PASSWORD = abcdef123456\n' > "$WT/nested dir/secret.txt"
git -C "$WT" add -- "nested dir/secret.txt"
expect_blocked "$WT" "secret in worktree" "worktree secret commit blocked"

printf 'SECRET_KEY = abcdefghij\n' > "$REPO2/sub dir/secret.txt"
git -C "$REPO2" add -- "sub dir/secret.txt"
expect_blocked "$REPO2" "secret in main repo" "main repo uses the same installed hook"

# 3. core.hooksPath with spaces, resolved from a subdirectory.
REPO3="$WORK/hooksPath repo"
new_repo "$REPO3"
git -C "$REPO3" config core.hooksPath "custom hooks"
mkdir -p "$REPO3/a/b"
install_from "$REPO3/a/b"
[[ -f "$REPO3/custom hooks/pre-commit" ]] || die "hook missing under core.hooksPath"
[[ ! -e "$REPO3/.git/hooks/pre-commit" ]] || die "hook wrongly written to .git/hooks"
ok "relative core.hooksPath with spaces resolved from subdirectory"

printf 'SECRET_KEY = abcdefghij\n' > "$REPO3/a/b/secret.txt"
git -C "$REPO3" add -- "a/b/secret.txt"
expect_blocked "$REPO3" "secret under core.hooksPath" "core.hooksPath hook blocks secret commit"

# 4. Existing hooks: refuse, --force, backup, chaining and idempotency.
REPO4="$WORK/existing hook repo"
new_repo "$REPO4"
HOOKS4=$(hook_dir "$REPO4")
ORIG="$WORK/original-hook.sh"
printf '#!/usr/bin/env bash\necho "custom-hook-ran" >> "%s"\n' "$WORK/chain.log" > "$ORIG"
cp "$ORIG" "$HOOKS4/pre-commit"
chmod +x "$HOOKS4/pre-commit"

if (cd "$REPO4" && bash "$INSTALLER") > "$WORK/install.out" 2>&1; then
  die "installer silently overwrote an existing hook"
fi
cmp -s "$ORIG" "$HOOKS4/pre-commit" || die "existing hook was modified without --force"
[[ ! -e "$HOOKS4/pre-commit.local" ]] || die "backup created without --force"
ok "existing different hook refused without --force and left untouched"

(cd "$REPO4" && bash "$INSTALLER" --force) > "$WORK/install.out" 2>&1 || {
  cat "$WORK/install.out" >&2
  die "--force install failed"
}
cmp -s "$ORIG" "$HOOKS4/pre-commit.local" || die "original hook was not backed up"
ok "--force backs up existing hook as pre-commit.local"

printf 'safe change\n' > "$REPO4/safe.txt"
git -C "$REPO4" add -- safe.txt
expect_allowed "$REPO4" "clean commit with chained hook" "clean commit allowed with original hook chained"
grep -q 'custom-hook-ran' "$WORK/chain.log" || die "chained hook did not run"
ok "original hook executed via chain"

printf '#!/usr/bin/env bash\nexit 7\n' > "$HOOKS4/pre-commit.local"
chmod +x "$HOOKS4/pre-commit.local"
printf 'another safe change\n' > "$REPO4/safe2.txt"
git -C "$REPO4" add -- safe2.txt
if git -C "$REPO4" commit -q -m "chained failure" > "$WORK/commit.out" 2>&1; then
  die "expected chained hook failure to block commit"
fi
grep -q 'pre-commit.local hook failed' "$WORK/commit.out" || die "chained hook failure not reported"
ok "chained hook failure blocks commit"
cp "$ORIG" "$HOOKS4/pre-commit.local"
chmod +x "$HOOKS4/pre-commit.local"
git -C "$REPO4" commit -q -m "restore after chained failure"

install_from "$REPO4"
install_from "$REPO4" --force
cmp -s "$ORIG" "$HOOKS4/pre-commit.local" || die "repeated --force clobbered pre-commit.local"
ok "repeated install and --force preserve the original backup"

printf '#!/usr/bin/env bash\necho other\n' > "$HOOKS4/pre-commit.local"
printf '#!/usr/bin/env bash\necho user hook\n' > "$HOOKS4/pre-commit"
if (cd "$REPO4" && bash "$INSTALLER" --force) > "$WORK/install.out" 2>&1; then
  die "--force overwrote a different pre-commit.local"
fi
ok "conflicting pre-commit.local is not overwritten"

if (cd "$REPO4" && bash "$INSTALLER" --bogus) >/dev/null 2>&1; then
  die "unknown argument was accepted"
fi
ok "unknown argument rejected"

if (cd "$WORK" && bash "$INSTALLER") >/dev/null 2>&1; then
  die "install outside a git work tree succeeded"
fi
ok "install outside a git work tree rejected"

printf 'All tests passed (%d checks).\n' "$CHECKS"
