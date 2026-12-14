#!/usr/bin/env bash
# Plumbing test for nexus/run_tasks.sh. No model is called: a fake `opencode` stands in for the agent.
# It checks the parts that matter when the real run is unattended: a passing task is committed,
# a failing test stops the run with the changes left uncommitted, and the other stop conditions hold.
#
#     bash nexus/test_run_tasks.sh        (Linux or WSL, after npm ci)
set -euo pipefail

SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
[[ "$(uname -s)" == "Linux" ]] || { echo "Linux or WSL only" >&2; exit 2; }
[[ -x "$SRC/node_modules/.bin/vitest" ]] || { echo "run npm ci first" >&2; exit 2; }
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
pass=0
ok() { pass=$((pass + 1)); echo "  ok   $1"; }
fail() { echo "  FAIL $1" >&2; [[ -f "$TMP/out" ]] && tail -n 25 "$TMP/out" >&2; exit 1; }
expect() { # expect <name> <exit-code> <pattern-in-output>
  [[ "$rc" == "$2" ]] || fail "$1: exit code $rc, wanted $2"
  grep -Eq "$3" "$TMP/out" || fail "$1: output does not match /$3/"
  ok "$1"
}

mkdir -p "$TMP/bin" "$TMP/sandbox/work"
cat > "$TMP/bin/opencode" <<'EOF'
#!/usr/bin/env bash
# Fake agent. Behaviour for task prompts is chosen by FAKE_MODE.
[[ "${1:-}" == "--version" ]] && { echo "0.0.0-fake"; exit 0; }
dir="" title="" prompt="${*: -1}"
while (( $# )); do case "$1" in --dir) dir="$2"; shift 2 ;; --title) title="$2"; shift 2 ;; *) shift ;; esac; done
echo '{"type":"step_start","timestamp":1,"sessionID":"ses_fake","part":{"type":"step-start"}}'
if [[ "$prompt" != *"TASK:"* ]]; then
  echo '{"type":"text","timestamp":2,"sessionID":"ses_fake","part":{"type":"text","text":"42"}}'
  exit 0
fi
n="$(sed -E 's/.*task ([0-9]+):.*/\1/' <<<"$title")"
case "${FAKE_MODE:-good}" in
  good)
    printf 'export const fake%s = %s;\n' "$n" "$n" > "$dir/src/core/fake_$n.ts"
    printf "import { expect, it } from 'vitest';\nimport { fake%s } from '../src/core/fake_%s';\nit('fake %s', () => expect(fake%s).toBe(%s));\n" "$n" "$n" "$n" "$n" "$n" > "$dir/tests/fake_$n.test.ts" ;;
  break-tests) printf "import { expect, it } from 'vitest';\nit('broken on purpose', () => expect(1).toBe(2));\n" > "$dir/tests/fake_broken.test.ts" ;;
  protected) echo "tampered" >> "$dir/nexus/TASKS.md" ;;
  nochange) ;;
  crash) echo '{"type":"error","timestamp":3,"sessionID":"ses_fake","error":{"name":"Boom"}}'; exit 3 ;;
esac
echo '{"type":"tool_use","timestamp":4,"sessionID":"ses_fake","part":{"type":"tool","tool":"edit"}}'
echo '{"type":"step_finish","timestamp":5,"sessionID":"ses_fake","part":{"type":"step-finish","tokens":{"input":10,"output":5,"reasoning":0,"cache":{"read":0,"write":0}},"cost":0}}'
EOF
cat > "$TMP/bin/nexus" <<'EOF'
#!/usr/bin/env bash
[[ "${1:-}" == "status" ]] && { echo "Not signed in. Run nexus login to sign in."; exit 0; }
exit 1
EOF
chmod +x "$TMP/bin/opencode" "$TMP/bin/nexus"

git clone -q "$SRC" "$TMP/sandbox/work/risklens"
cd "$TMP/sandbox/work/risklens"
# Test the scripts as they are in the working copy, committed or not.
cp "$SRC"/nexus/run_tasks.sh "$SRC"/nexus/summarize_run.mjs "$SRC"/nexus/TASKS.md nexus/
cp "$SRC"/.gitignore .
git config user.name "test" && git config user.email "test@example.invalid"
git add -A && git commit -q --allow-empty -m "test baseline"
ln -s "$SRC/node_modules" node_modules
export PATH="$TMP/bin:$PATH"
run() { rc=0; "$@" >"$TMP/out" 2>&1 || rc=$?; }
commits() { git log --oneline | grep -c "$1" || true; }

echo "run_tasks.sh plumbing test"
run env FAKE_MODE=good bash nexus/run_tasks.sh 1 1
expect "refuses to run when the Nexus CLI is not signed in" 2 "not signed in"

run env SKIP_NEXUS_CHECK=1 AGENT_MODEL=fake/model FAKE_MODE=good COMMIT_TRAILER="Trailer: x" bash nexus/run_tasks.sh 1 1
expect "a passing task is committed" 0 "committed [0-9a-f]{7}"
[[ "$(commits '^[0-9a-f]* Task 1: ')" == "1" ]] || fail "expected exactly one Task 1 commit"
git log -1 --format=%B HEAD~1 | grep -q "PLUMBING TEST, NOT NEXUS WORK" || fail "a non-Nexus run must say so in the commit message"
git log -1 --format=%B HEAD~1 | grep -q "^Trailer: x$" || fail "commit trailer missing"
[[ -z "$(git status --porcelain)" ]] || fail "tree should be clean after a passing run"
node -e 'const r=require("./nexus/runs/task-1.json"); if(r.agent.tokens.input!==10||r.agent.tools.edit!==1||r.routedThroughNexus!==false||!/passed/.test(r.tests.tests)) process.exit(1)' || fail "run summary is wrong"
grep -q "no (plumbing test)" nexus/runs/README.md || fail "index must mark non-Nexus runs"
ok "summary, index, trailer and honesty marker are written"

run env SKIP_NEXUS_CHECK=1 AGENT_MODEL=fake/model FAKE_MODE=break-tests bash nexus/run_tasks.sh 2 3
expect "a failing test stops the run" 1 "task 2: typecheck or tests FAILED"
[[ "$(commits '^[0-9a-f]* Task [23]: ')" == "0" ]] || fail "nothing may be committed after a failing test"
[[ -f tests/fake_broken.test.ts ]] || fail "the failing change must be left in place for inspection"
grep -q "Task 3" "$TMP/out" && fail "the run must not continue to task 3"
ok "failing change left uncommitted, later tasks not started"
git checkout -q . && git clean -fdq -e node_modules

for mode in protected nochange crash; do
  run env SKIP_NEXUS_CHECK=1 AGENT_MODEL=fake/model FAKE_MODE=$mode bash nexus/run_tasks.sh 2 2
  case $mode in
    protected) expect "protected paths stop the run" 1 "touched protected paths" ;;
    nochange) expect "an agent that changes nothing stops the run" 1 "changed nothing" ;;
    crash) expect "an agent failure stops the run" 1 "exited with status 3" ;;
  esac
  [[ "$(commits '^[0-9a-f]* Task 2: ')" == "0" ]] || fail "$mode: nothing may be committed"
  git checkout -q . && git clean -fdq -e node_modules
done

echo "dirty" > stray.txt
run env SKIP_NEXUS_CHECK=1 AGENT_MODEL=fake/model bash nexus/run_tasks.sh 2 2
expect "refuses to start on a dirty tree" 2 "not clean"
rm stray.txt

echo "$pass checks passed"
