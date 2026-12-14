# Fireworks Nexus usage log

The buildathon requires that the project is built with Fireworks Nexus and that the usage can be matched to the registered account. This file is the honest record.

**Status on 14 December 2026: no work has gone through Nexus yet.** The Nexus account for the registered email could not be completed without the account owner (phone verification), so the first version was written without it. Until the table below has real entries, this project does not meet the Nexus requirement and should not be judged as if it did.

## Setup (track: Indie, model option: Nexus Auto, open weights only, coding agent: OpenCode)

```bash
# Git Bash on Windows, Node 22+
bash nexus/setup.sh     # installs the Nexus CLI and OpenCode, runs `nexus login`, connects OpenCode
```

## Planned work through Nexus

Each item is real, unfinished work on this project. Prompts are in [nexus/TASKS.md](nexus/TASKS.md). Fill in the last three columns from the session and the Nexus dashboard; leave a row empty rather than guess.

| # | Task | Commit | Model(s) that served it | Notes |
|---|---|---|---|---|
| 1 | SARIF output (`--format sarif`) so findings show up in GitHub code scanning | | | |
| 2 | New Terraform rules: public EKS endpoint, Lambda permission with principal `*`, KMS key policy, CloudTrail or GuardDuty disabled | | | |
| 3 | New Kubernetes rules: Ingress TLS removed, `automountServiceAccountToken` enabled, Pod Security labels loosened on a Namespace | | | |
| 4 | Price table: GCP Cloud SQL, Azure VM and database sizes; `--prices <file>` override | | | |
| 5 | Run `--brief` against live Nexus Auto on both examples; record the serving model and fix anything the stub did not reveal | | | |

## Evidence

- Dashboard screenshot (redacted): _not yet taken_
- Estimated savings shown by the dashboard: _not yet available_
