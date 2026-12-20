# Fireworks Nexus usage log

The buildathon requires that the project is built with Fireworks Nexus and that the usage can be matched to the registered account. This file is the honest record of that.

## Status

**As of 14 December 2026, 18:15 UTC: no model call has been routed through Nexus for this project.** Until the table below has real entries, this project does not meet the Nexus requirement and should not be judged as if it did.

What exists so far:

- The first version of RiskLens (rule engine, CLI, web UI, tests, examples) was written with Claude Code directly, not through Nexus. The README says the same.
- The tooling for the Nexus work is installed and tested: Nexus CLI v0.12.8 and OpenCode 1.19.6, inside a sandbox in WSL, with Nexus Auto limited to Fireworks-hosted open models (`nexus auto --providers fireworks`).
- The Nexus CLI cannot sign in yet. `nexus login` ends with `account_suspended: Your Fireworks account is suspended. Add credits [...] then run nexus login again.` The account has no active plan. The buildathon's Nexus Pro pass is a coupon sent by email to approved builders, and the application is still under review.
- `nexus/run_tasks.sh` is ready to run the tasks below unattended once sign-in works. Its plumbing is tested with a fake agent (`nexus/test_run_tasks.sh`, 19 checks, also run in CI). OpenCode 1.19.6 itself was also run unattended in the sandbox, the way the script runs it, against a local mock of the chat-completions API (no Nexus, no Fireworks, no key): it made the tool call, wrote the file, answered, exited cleanly, and `opencode export` recorded the provider. No real model has worked on this repository through Nexus yet.

## How the Nexus work is done

Track: Indie. Model option: Nexus Auto, open weights only. Coding agent: OpenCode.

```bash
# inside WSL (Ubuntu) or Linux, Node 22+
bash nexus/setup.sh                      # sandboxed install, open-models-only, sign-in, clone
source ~/risklens-nexus/env.sh && cd ~/risklens-nexus/work/risklens
bash nexus/run_tasks.sh                  # tasks 1 to 5, one commit per passing task
```

`nexus/setup.sh` installs both tools into one directory that is used as their `HOME`, so they cannot touch other dotfiles, and it never connects Claude Code to Nexus.

`nexus/run_tasks.sh` takes each section of [nexus/TASKS.md](nexus/TASKS.md) as the prompt for one OpenCode session routed through Nexus Auto. When the agent stops, the script itself runs `npm run typecheck` and `npm test`. A task is committed only if both pass; the first failure stops the run and leaves the changes uncommitted for a person to inspect. The agent may not commit, push, fetch from the web, or edit the task list, the scripts, the workflows or the submission text (`opencode.json` and a path check enforce this). The script refuses to label a commit as Nexus work unless OpenCode is connected to Nexus, the model is a Nexus one, and OpenCode's own stored record of the session (`opencode export`) shows that every answer came through the provider that `nexus opencode on` writes (`nexus-fireworks`); the same check runs on a one-line routing question before any task starts. It refuses to commit if the API key shows up in the changes. Each commit message says how the change was produced, and `nexus/runs/` keeps a short machine-written summary per task (tokens, tool calls and test result as recorded by OpenCode).

The prompts in `nexus/TASKS.md` and the scripts were written with Claude Code. The code changes for the tasks are to be written by the open-weight model that Nexus Auto selects.

## Work through Nexus

Each item is real, unfinished work on this project. A row is filled in only after its run, from `nexus/runs/` and the Nexus dashboard. Empty means not done.

| # | Task | Commit | Model(s) that served it | What had to be fixed by hand |
|---|---|---|---|---|
| 1 | SARIF output (`--format sarif`) so findings show up in GitHub code scanning | | | |
| 2 | New Terraform rules: public EKS endpoint, Lambda permission with principal `*`, KMS key policy, CloudTrail or GuardDuty disabled | | | |
| 3 | New Kubernetes rules: Ingress TLS removed, `automountServiceAccountToken` enabled, Pod Security labels loosened on a Namespace | | | |
| 4 | Price table: GCP Cloud SQL, Azure VM and database sizes; `--prices <file>` override | | | |
| 5 | Run `--brief` against live Nexus Auto on both examples; record the serving model and fix anything the stub did not reveal | | Terraform: `glm-5p3`; Kubernetes: `deepseek-v4p1-flash-1214-ultrafast` | Raised `--brief` `max_tokens` from 700 to 2048 and tightened the prompt; the model was truncating the JSON reply on the larger Kubernetes finding list. Added a truncated-reply regression test; `parseBrief` still rejects unknown finding ids. |

## Evidence

- Dashboard screenshot (redacted): _not yet taken; there is no usage to show_
- Estimated savings shown by the dashboard: _not yet available_
