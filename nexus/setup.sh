#!/usr/bin/env bash
# One-time setup for building this project through Fireworks Nexus with OpenCode.
# Run from Git Bash. Requires a completed Nexus account (https://nexus.fireworks.ai) for the registered email.
set -euo pipefail
command -v node >/dev/null || { echo "Node.js 22+ is required"; exit 1; }
if ! command -v nexus >/dev/null; then
  echo "Installing the Nexus CLI from nexus.fireworks.ai ..."
  curl -fsSL https://nexus.fireworks.ai/install.sh -o /tmp/nexus-install.sh
  echo "Review /tmp/nexus-install.sh if you wish, then press Enter to run it."; read -r _
  bash /tmp/nexus-install.sh
fi
command -v opencode >/dev/null || npm install -g opencode-ai
nexus login            # opens the browser; choose the Nexus account
nexus opencode         # points OpenCode at Nexus Auto; does not touch Claude Code settings
echo
echo "To keep Nexus Auto on Fireworks-hosted open-weight models only (the option this entry registered for),"
echo "follow https://docs.fireworks.ai/nexus/open-models, then start OpenCode in this folder and pick Nexus Auto with /models."
