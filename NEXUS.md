# Fireworks Nexus usage log

The buildathon requires that the project is built with Fireworks Nexus and that the usage can be matched to the registered account. This file is the honest record of that.

## Status

**Done on 20 December 2026.** Five tasks were run through OpenCode routed by Fireworks Nexus (Nexus Auto, Fireworks-hosted open models only) from Nexus account `jainbhavishya-y54oel`. All five passed the typecheck and the unit tests that the runner executes after the agent stops, and each is one commit. The whole run took about eight minutes (02:15 to 02:23 UTC).

What is and is not Nexus work:

- The first version of RiskLens (rule engine, CLI, web UI, tests, examples) was written with Claude Code directly, not through Nexus. So were the prompts in `nexus/TASKS.md`, the runner scripts and this file.
- The code for the five tasks below was written by the open-weight models that Nexus Auto selected, unattended. The Nexus dashboard for the account shows two models for the run: `deepseek-v4p1-flash-1214` and `glm-5p3`, 3.95 million tokens in total (most of them cached context re-read between steps).
- Afterwards the diff was read by a person with Claude Code and two defects in the agent's work were fixed by hand. They are listed in the last column of the table and are a separate commit, so the agent's commits stay exactly as it wrote them.

An earlier blocker, for the record: until 20 December the Nexus CLI could not sign in because the buildathon pass was tied to the registration email while the first Nexus account was under another email. The work was done from a Nexus account on the registration email.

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

Run summaries (steps, tokens, tool calls, test result, as recorded by OpenCode) are in [nexus/runs/](nexus/runs/README.md). OpenCode only sees the model id `auto`, so it cannot say which model answered a given task; the models named here come from the Nexus dashboard for the whole run, except task 5, where the API reply itself names the serving model.

| # | Task | Commit | Model(s) | What had to be fixed by hand |
|---|---|---|---|---|
| 1 | SARIF output (`--format sarif`) so findings show up in GitHub code scanning | `2018658` | Nexus Auto (`deepseek-v4p1-flash-1214`, `glm-5p3`) | Yes. The agent put the line number of "before" evidence next to the "after" file name, so a removed NetworkPolicy pointed at an unrelated line; its own test accepted that. Fixed: a line is only reported with the file it was read from, and Terraform results now carry the plan file as their location (code scanning needs one). |
| 2 | New Terraform rules: public EKS endpoint, Lambda permission with principal `*`, KMS key policy, CloudTrail or GuardDuty disabled | `1ebfef4` | same | Yes. The KMS rule reported every new key that has AWS's default key policy (`kms:*` for the account root) as a high-severity widening. Fixed: that statement is the baseline for a created key; anything beyond it is still reported. |
| 3 | New Kubernetes rules: Ingress TLS removed, `automountServiceAccountToken` enabled, Pod Security labels loosened on a Namespace | `d8ea8c9` | same | Nothing. |
| 4 | Price table: GCP Cloud SQL tiers, Azure Linux and Windows VM sizes; `--prices <file>` override | `53de478` | same | Nothing changed. The prices are the model's indicative figures and were not checked against the providers' price lists; the output and README label them as indicative. |
| 5 | Run `--brief` against live Nexus Auto on both examples; record the serving model and fix anything the stub did not reveal | `6fa2b71` | Terraform brief served by `glm-5p3`, Kubernetes brief by `deepseek-v4p1-flash-1214-ultrafast` | Nothing by hand. The agent found that the model's JSON reply was cut off on the longer Kubernetes finding list, raised `max_tokens` from 700 to 2048, tightened the prompt and added a regression test for a truncated reply. `parseBrief` still rejects unknown finding ids. Re-run by hand afterwards on both examples: both briefs came back valid. |

Probed after the run with a hand-made plan (ten resources, including cases that must stay quiet): the new rules fired where they should, stayed silent on a service-scoped Lambda permission and an unchanged key policy, left an unknown Azure size unpriced and counted it, and all 18 citations verified.

## Evidence

- Nexus dashboard, Analytics > Usage, 20 December 2026: 3.95M tokens, models `deepseek-v4p1-flash-1214` and `glm-5p3`. The screenshot goes in the private submission form, as the rules ask.
- Savings: the dashboard had not yet computed a figure when this was written, shortly after the run.
- In this repository: the five `Task N:` commits, each naming the runner and the prompt section, and `nexus/runs/task-N.json`.
