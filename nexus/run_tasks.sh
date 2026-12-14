#!/usr/bin/env bash
# Run the tasks in nexus/TASKS.md, one at a time, through OpenCode routed by Fireworks Nexus
# (Nexus Auto limited to Fireworks-hosted open models).
#
#     source ~/risklens-nexus/env.sh && cd ~/risklens-nexus/work/risklens
#     bash nexus/run_tasks.sh          # tasks 1 to 5
#     bash nexus/run_tasks.sh 3 5      # tasks 3 to 5 (resume after fixing something)
#
# Run it from the clone that nexus/setup.sh made on the Linux filesystem (WSL or Linux).
#
# For each task: the agent works on the repository, then this script (not the agent) runs the
# typecheck and the unit tests. If the agent fails, changes nothing, touches protected paths, or
# a test fails, the run STOPS there and leaves the working tree as it is, uncommitted, for a
# person to look at. Passing tasks are committed one by one. Nothing is pushed.
#
# What is kept:
#   nexus/logs/   raw agent event streams, OpenCode's exported session per task (`opencode export`,
#                 the record of which provider answered) and test output (all ignored by git)
#   nexus/runs/   one small factual JSON summary per task plus an index, committed
#
# Environment:
#   TASK_TIMEOUT    seconds allowed per task (default 3600)
#   ROUTING_TIMEOUT seconds allowed for the one-line routing check before task 1 (default 600)
#   SYNC_TO         path of another clone (e.g. the Windows working copy under /mnt/c); when set,
#                   the result is pushed there as branch nexus-work at the end
#   COMMIT_TRAILER  extra line appended to each commit message
#   AGENT_MODEL     provider/model override for OpenCode (default: what `nexus opencode` set, Nexus Auto)
#   SKIP_NEXUS_CHECK=1 with AGENT_MODEL set: plumbing tests only. Commits made this way are NOT
#                   Nexus work and say so in their message.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="${RISKLENS_NEXUS_ENV:-$ROOT/../../env.sh}"
# shellcheck disable=SC1090
[[ -f "$ENV_FILE" ]] && source "$ENV_FILE"
cd "$ROOT"

FIRST="${1:-1}"
LAST="${2:-5}"
TASKS_FILE="${TASKS_FILE:-nexus/TASKS.md}"
LOG_DIR="nexus/logs"
RUN_DIR="nexus/runs"
TASK_TIMEOUT="${TASK_TIMEOUT:-3600}"
PROTECTED='^(nexus/(TASKS\.md|setup\.sh|run_tasks\.sh|summarize_run\.mjs)|submission/|\.github/|opencode\.json|LICENSE)'
# OpenCode provider ids that only `nexus opencode on` writes (Nexus CLI v0.12).
NEXUS_PROVIDERS='(nexus-fireworks|fireworks-azure)'

die() { echo "run_tasks: $1" >&2; exit "${2:-1}"; }
say() { printf '\n== %s\n' "$*"; }

[[ "$(uname -s)" == "Linux" ]] || die "run this inside WSL or Linux" 2
[[ "$ROOT" != /mnt/* ]] || die "run this from the clone on the Linux filesystem (see nexus/setup.sh), not from /mnt/..." 2
[[ "$FIRST" =~ ^[0-9]+$ && "$LAST" =~ ^[0-9]+$ ]] || die "usage: bash nexus/run_tasks.sh [first] [last]" 2
command -v opencode >/dev/null || die "opencode not found; run nexus/setup.sh and source its env.sh" 2
[[ -x node_modules/.bin/vitest ]] || npm ci
[[ -z "$(git status --porcelain)" ]] || die "the working tree is not clean; commit or stash first" 2
[[ -n "$(git config user.email || true)" ]] || die "set a git identity in this clone first: git config user.name ... && git config user.email ..." 2
git check-ignore -q "$LOG_DIR/x" || die "$LOG_DIR must be ignored by git (add it to .gitignore) so raw agent output is never committed" 2
mkdir -p "$LOG_DIR" "$RUN_DIR"

MODEL_ARGS=()
NEXUS_ROUTED=1
if [[ "${SKIP_NEXUS_CHECK:-}" == "1" ]]; then
  [[ -n "${AGENT_MODEL:-}" ]] || die "SKIP_NEXUS_CHECK=1 needs AGENT_MODEL" 2
  NEXUS_ROUTED=0
  echo "WARNING: plumbing test with $AGENT_MODEL. This run is NOT routed through Fireworks Nexus."
else
  command -v nexus >/dev/null || die "nexus CLI not found; run nexus/setup.sh" 2
  status_out="$(nexus status 2>&1 || true)"
  if grep -q '^Not signed in' <<<"$status_out"; then
    die "the Nexus CLI is not signed in. Run: nexus login --browser --no-open   (needs an active Nexus plan)" 2
  fi
  nexus auto 2>&1 | grep -Eq 'Providers:[[:space:]]+fireworks' || nexus auto --providers fireworks >/dev/null
  nexus opencode on >/dev/null || die "could not connect OpenCode to Nexus (nexus opencode on failed)" 2
  oc_status="$(nexus opencode status 2>&1 || true)"
  sed 's/^/   /' <<<"$oc_status"
  grep -Eq '^Connection:[[:space:]]+on' <<<"$oc_status" || die "OpenCode is not connected to Nexus according to 'nexus opencode status'" 2
  # A commit may only claim Nexus routing if the model really is a Nexus one. `nexus opencode on`
  # writes its provider as `nexus-fireworks` (`fireworks-azure` with --azure); both ids are Nexus-only.
  [[ -z "${AGENT_MODEL:-}" || "$AGENT_MODEL" =~ ^$NEXUS_PROVIDERS/ ]] || die "AGENT_MODEL=$AGENT_MODEL is not a Nexus model (expected nexus-fireworks/...); use SKIP_NEXUS_CHECK=1 for a plumbing test" 2
fi
[[ -n "${AGENT_MODEL:-}" ]] && MODEL_ARGS=(-m "$AGENT_MODEL")

run_agent() { # run_agent <title> <prompt> <events-file> <stderr-file>
  # -k: OpenCode can ignore SIGTERM, so follow up with SIGKILL.
  timeout -k 20 "$TASK_TIMEOUT" opencode run --auto --format json "${MODEL_ARGS[@]}" --title "$1" --dir "$ROOT" "$2" >"$3" 2>"$4"
}

# OpenCode's `run --format json` events do not say which provider answered; its stored session does.
export_session() { # export_session <events-file> <out-file>
  local sid
  sid="$(grep -o '"sessionID":"[^"]*"' "$1" | head -1 | cut -d'"' -f4 || true)"
  : >"$2"
  [[ -n "$sid" ]] || return 1
  timeout -k 10 120 opencode export "$sid" >"$2" 2>/dev/null || timeout -k 10 120 opencode export "$sid" >"$2" 2>/dev/null
}

say "Routing check"
# Generous on purpose: a cold OpenCode start (fresh data dir, slow models.dev fetch) took over two minutes in WSL.
if ! TASK_TIMEOUT="${ROUTING_TIMEOUT:-600}" run_agent "RiskLens routing check" "What is 17 + 25? Reply with only the number. Do not use any tools." "$LOG_DIR/smoke.events.jsonl" "$LOG_DIR/smoke.stderr.log"; then
  tail -c 600 "$LOG_DIR/smoke.events.jsonl" >&2 || true
  tail -c 600 "$LOG_DIR/smoke.stderr.log" >&2 || true
  die "the routing check failed: no model answered. See $LOG_DIR/smoke.*" 2
fi
grep -q '42' "$LOG_DIR/smoke.events.jsonl" || die "the routing check returned no usable answer. See $LOG_DIR/smoke.events.jsonl" 2
[[ -z "$(git status --porcelain)" ]] || die "the routing check changed files, which it must not" 2
if [[ "$NEXUS_ROUTED" == "1" ]]; then
  export_session "$LOG_DIR/smoke.events.jsonl" "$LOG_DIR/smoke.export.json" || die "could not read OpenCode's record of the routing check (opencode export failed)" 2
  node nexus/summarize_run.mjs --task 0 --title "routing check" --events "$LOG_DIR/smoke.events.jsonl" --export "$LOG_DIR/smoke.export.json" --routed 1 >"$LOG_DIR/smoke.json"
  other="$(node nexus/summarize_run.mjs --check-providers "$LOG_DIR/smoke.json" "$NEXUS_PROVIDERS")"
  [[ -z "$other" ]] || die "the routing check was not answered through Nexus according to OpenCode's session record ($other). See $LOG_DIR/smoke.export.json" 2
  echo "   a model answered through OpenCode provider $(node -p 'require("./'"$LOG_DIR"'/smoke.json").agent.providers.join(", ")')."
else
  echo "   a model answered."
fi

PREAMBLE='You are working in the RiskLens repository (TypeScript; read README.md first). Do exactly the task below and nothing else.
Rules: keep existing behaviour and existing tests working; follow the style of the surrounding code; every new rule or feature needs tests.
Do not edit nexus/TASKS.md, nexus/*.sh, nexus/*.mjs, submission/, .github/, opencode.json or LICENSE. Do not edit NEXUS.md unless the task tells you to.
Do not commit, push, or install new dependencies. When you think you are done, run `npm run typecheck` and `npm test` and fix whatever fails.
Finish with a short plain summary of what you changed and anything you could not do.

TASK:
'

for (( n = FIRST; n <= LAST; n++ )); do
  title="$(sed -n "s/^## ${n}\. //p" "$TASKS_FILE" | head -1)"
  [[ -n "$title" ]] || die "no task $n in $TASKS_FILE" 2
  body="$(awk -v n="$n" '/^## /{on = ($2 == n".")} on && !/^## /' "$TASKS_FILE")"
  [[ -n "${body//[[:space:]]/}" ]] || die "task $n in $TASKS_FILE is empty" 2
  say "Task $n: $title"
  events="$LOG_DIR/task-$n.events.jsonl"
  started="$(date -u +%Y-%m-%dT%H:%M:%SZ)"

  rc=0
  if [[ "$n" == "5" && "$NEXUS_ROUTED" == "1" ]]; then
    # Task 5 calls the live API itself. The key comes straight from the Nexus key store and is never printed.
    key="$(nexus key export 2>/dev/null || true)"
    [[ -n "$key" ]] || die "task 5 needs the Nexus API key, but 'nexus key export' returned nothing" 2
    FIREWORKS_API_KEY="$key" run_agent "RiskLens task $n: $title" "$PREAMBLE$body" "$events" "$LOG_DIR/task-$n.stderr.log" || rc=$?
    unset key
  else
    run_agent "RiskLens task $n: $title" "$PREAMBLE$body" "$events" "$LOG_DIR/task-$n.stderr.log" || rc=$?
  fi
  finished="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  if (( rc != 0 )); then
    tail -c 800 "$events" >&2 || true
    die "task $n: the agent exited with status $rc (124 means it ran out of time). Nothing was committed. Raw output: $events"
  fi
  export_session "$events" "$LOG_DIR/task-$n.export.json" || echo "   warning: opencode export failed for task $n" >&2

  changed="$(git status --porcelain)"
  [[ -n "$changed" ]] || die "task $n: the agent changed nothing. Raw output: $events"
  touched_protected="$(git status --porcelain | cut -c4- | grep -E "$PROTECTED" || true)"
  [[ -z "$touched_protected" ]] || die "task $n: the agent touched protected paths, nothing was committed: $touched_protected"

  echo "   agent finished; running typecheck and unit tests"
  if ! { npm run typecheck && NO_COLOR=1 npm test; } >"$LOG_DIR/task-$n.tests.log" 2>&1; then
    tail -n 40 "$LOG_DIR/task-$n.tests.log" >&2
    die "task $n: typecheck or tests FAILED. The changes are left uncommitted for inspection. Full log: $LOG_DIR/task-$n.tests.log"
  fi
  { sed 's/\x1b\[[0-9;]*m//g' "$LOG_DIR/task-$n.tests.log" | grep -E '^ *Tests +[0-9]+' | tail -1 | sed 's/^ */   unit tests: /'; } || true

  git add -A
  if [[ "$NEXUS_ROUTED" == "1" ]]; then
    # Never commit the API key, however it got into a file.
    key="$(nexus key export 2>/dev/null || true)"
    if [[ -n "$key" ]] && git diff --cached | grep -qF -- "$key"; then
      unset key
      git reset -q
      die "task $n: the Nexus API key appears in the changes. Nothing was committed; remove it and rotate the key (nexus login --browser --force)."
    fi
    unset key
  fi

  node nexus/summarize_run.mjs --task "$n" --title "$title" --events "$events" --tests "$LOG_DIR/task-$n.tests.log" \
    --export "$LOG_DIR/task-$n.export.json" \
    --started "$started" --finished "$finished" --routed "$NEXUS_ROUTED" --model "${AGENT_MODEL:-nexus-auto}" >"$RUN_DIR/task-$n.json"
  if [[ "$NEXUS_ROUTED" == "1" ]]; then
    # OpenCode's stored session must show that every answer came through the Nexus provider.
    other="$(node nexus/summarize_run.mjs --check-providers "$RUN_DIR/task-$n.json" "$NEXUS_PROVIDERS")"
    if [[ "$other" == "UNVERIFIED" ]]; then
      git reset -q
      die "task $n: OpenCode's session record could not be read (opencode export), so Nexus routing is not confirmed. Nothing was committed. See $LOG_DIR/task-$n.export.json"
    fi
    if [[ -n "$other" ]]; then
      git reset -q
      die "task $n: OpenCode recorded a provider that is not Nexus ($other). Nothing was committed."
    fi
  fi

  if [[ "$NEXUS_ROUTED" == "1" ]]; then
    how="Written by OpenCode $(opencode --version) routed through Fireworks Nexus (Nexus Auto, Fireworks-hosted open models only), unattended."
  else
    how="PLUMBING TEST, NOT NEXUS WORK: written by OpenCode $(opencode --version) with ${AGENT_MODEL}."
  fi
  git add -A
  git commit -q -m "Task $n: $title" -m "$how
Prompt: nexus/TASKS.md section $n. Typecheck and unit tests were run by nexus/run_tasks.sh after the agent finished and passed.
Run summary: $RUN_DIR/task-$n.json${COMMIT_TRAILER:+

$COMMIT_TRAILER}"
  echo "   committed $(git rev-parse --short HEAD)"
done

say "Index"
node nexus/summarize_run.mjs --index "$RUN_DIR" >"$RUN_DIR/README.md"
git add "$RUN_DIR/README.md"
git commit -q -m "Record the agent run index${COMMIT_TRAILER:+

$COMMIT_TRAILER}" || true
cat "$RUN_DIR/README.md"

if [[ -n "${SYNC_TO:-}" ]]; then
  say "Pushing to $SYNC_TO as branch nexus-work"
  git -c safe.directory='*' push --force "$SYNC_TO" "HEAD:refs/heads/nexus-work"
  echo "   In that clone: git merge --ff-only nexus-work"
fi
echo
echo "Done. Browser tests are not run here (they need system libraries): run 'npm run e2e' where a browser is available."
