#!/usr/bin/env bash
# One-time setup for building RiskLens through Fireworks Nexus with OpenCode.
#
# Run inside WSL (Ubuntu) or Linux, as a normal user, with Node.js 22+:
#     bash nexus/setup.sh
#
# Everything goes into one sandbox directory that is used as HOME for both tools, so neither
# the Nexus CLI nor OpenCode can touch your real dotfiles, and in particular nothing can touch
# any Claude Code configuration (~/.claude). This script never runs `nexus claude`; do not run
# it yourself in this sandbox either.
#
# What it does:
#   1. creates the sandbox (default ~/risklens-nexus) and an env.sh that points HOME at it
#   2. downloads the Nexus CLI installer, shows its checksum, and runs it only after you agree
#   3. installs OpenCode (npm package opencode-ai) into the sandbox
#   4. limits Nexus Auto to Fireworks-hosted open models (the option this entry registered for)
#   5. signs in: prints a URL to open in a browser where you are signed in to nexus.fireworks.ai
#      with the SAME email you registered for the buildathon
#   6. connects OpenCode to Nexus and clones this repository into the sandbox
#
# Safe to re-run: finished steps are skipped.
set -euo pipefail

OPENCODE_VERSION="${OPENCODE_VERSION:-1.19.6}"
REPO_URL="${RISKLENS_REPO_URL:-https://github.com/bhavishyajain545/risklens.git}"
REAL_HOME="$HOME"
SANDBOX="${RISKLENS_NEXUS_HOME:-$REAL_HOME/risklens-nexus}"

[[ "$(uname -s)" == "Linux" ]] || { echo "Run this inside WSL or Linux, not Git Bash or macOS." >&2; exit 2; }
command -v node >/dev/null || { echo "Node.js 22+ is required." >&2; exit 2; }
(( $(node -p "process.versions.node.split('.')[0]") >= 22 )) || { echo "Node.js 22+ is required (found $(node -v))." >&2; exit 2; }

mkdir -p "$SANDBOX"
cat > "$SANDBOX/env.sh" <<EOF
# Sandbox environment for the Nexus CLI and OpenCode (RiskLens). Source this, do not execute it.
export REAL_HOME="$REAL_HOME"
export HOME="$SANDBOX"
export XDG_CONFIG_HOME="\$HOME/.config" XDG_DATA_HOME="\$HOME/.local/share" XDG_CACHE_HOME="\$HOME/.cache" XDG_STATE_HOME="\$HOME/.local/state"
export npm_config_prefix="\$HOME/.npm-global" npm_config_cache="\$HOME/.npm"
# Deliberately short: no Windows interop paths, no /usr/local/bin.
export PATH="\$HOME/.local/bin:\$HOME/.npm-global/bin:/usr/bin:/bin"
export BROWSER=/bin/true NO_UPDATE_NOTIFIER=1
EOF
# shellcheck disable=SC1091
source "$SANDBOX/env.sh"
cd "$HOME"

if ! command -v nexus >/dev/null; then
  curl -fsSL https://nexus.fireworks.ai/install.sh -o "$HOME/nexus-install.sh"
  echo "Downloaded the Nexus CLI installer to $HOME/nexus-install.sh"
  echo "sha256: $(sha256sum "$HOME/nexus-install.sh" | cut -d' ' -f1)"
  echo "It installs under \$HOME/.nexus and \$HOME/.local/bin, where HOME is the sandbox ($HOME)."
  if [[ "${1:-}" != "--yes" ]]; then
    read -r -p "Read it if you wish (less $HOME/nexus-install.sh), then type yes to run it: " answer
    [[ "$answer" == "yes" ]] || { echo "Stopped before running the installer."; exit 1; }
  fi
  # Feed it on stdin, exactly like the documented 'curl | bash', so it bootstraps from the release tarball.
  bash < "$HOME/nexus-install.sh"
fi
nexus --version

command -v opencode >/dev/null || npm install -g "opencode-ai@${OPENCODE_VERSION}"
echo "OpenCode $(opencode --version)"

nexus auto --providers fireworks >/dev/null
echo "Nexus Auto limited to Fireworks-hosted open models."

status_out="$(nexus status 2>&1 || true)"
if grep -q '^Not signed in' <<<"$status_out"; then
  echo
  echo "Sign-in: a URL is printed below. Open it in a browser where you are signed in to"
  echo "nexus.fireworks.ai with the email you registered for the buildathon, then click Approve."
  echo "If the page says the account is suspended, the Nexus plan is not active yet: redeem the"
  echo "buildathon coupon (or choose a plan yourself), then re-run this script."
  nexus login --browser --no-open || { echo "Sign-in did not complete; nothing else was changed." >&2; exit 3; }
fi

nexus opencode on
nexus opencode status

if [[ ! -d "$HOME/work/risklens/.git" ]]; then
  mkdir -p "$HOME/work"
  git clone "$REPO_URL" "$HOME/work/risklens"
fi
cd "$HOME/work/risklens"
[[ -x node_modules/.bin/vitest ]] || npm ci

echo
echo "Ready. Next:"
echo "    source $SANDBOX/env.sh && cd $HOME/work/risklens && bash nexus/run_tasks.sh"
