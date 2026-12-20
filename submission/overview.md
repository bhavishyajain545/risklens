# RiskLens: submission text (Fireworks Ultra-fast Buildathon)

Submit from the participant dashboard by Sunday 20 December 2026, 8:59 PM PST (Monday 21 December, 10:29 IST). The form asks for one description of up to 180 characters, a public GitHub repository, a demo, how Nexus was used, and two redacted Nexus screenshots: Analytics > Usage, then Savings.

**Project name:** RiskLens

**One line:** A risk-ranked review of Terraform plans and Kubernetes manifest diffs in which every finding cites the input and every citation is re-checked.

**Description for the form (177 characters):** Ranks the risky changes in a Terraform plan or Kubernetes diff: data loss, IAM widening, exposure, blast radius. Every finding cites the input, and every citation is re-checked.

**Track:** Indie. **Builder:** Bhavishya Jain (solo). **Coding agent:** OpenCode. **Nexus model option:** Nexus Auto, open-weight models only.

**Repository:** https://github.com/bhavishyajain545/risklens
**Live demo:** https://bhavishyajain545.github.io/risklens/
**Demo video:** recorded live in the buildathon's own recorder on the submission form (3:14, narrated by the builder, camera on). The form takes no upload or link. The screen part is produced by `demo/make_video.py`.

## Project overview

**Intended user.** The engineer who approves infrastructure pull requests: a platform or DevOps lead reading a `terraform plan` or a Kubernetes diff before it reaches production.

**Problem.** Plans and diffs are long and flat. "Must be replaced" looks the same for a production database as for a launch template. A one-line change that turns on storage encryption reads as an improvement; the plan for it destroys the database, and the same pull request quietly switches off deletion protection and the final snapshot so the apply goes through. Reviewers skim, and the costly mistakes are the ones that look routine. Policy linters answer "does this violate a rule"; they do not answer "what in this particular change should I look at first, and where is the proof".

**Approach.** RiskLens reads the plan JSON (or the manifests before and after) and ranks what the change does in five categories: irreversible operations, IAM widening, exposure, blast radius and cost. Three design decisions:

1. Findings are about the change, not the state. Policies are compared statement by statement with the previous version, ingress rules with the previous rules, so only new risk is reported.
2. Every finding carries citations as data: a JSON pointer into the plan, or file, line and pointer into the manifest, plus the value found there. The engine cannot emit a finding without one, the CLI re-resolves every citation before printing, and `risklens verify` repeats that check on a saved review.
3. Blast radius comes from the plan's own reference graph, including references through module inputs and outputs, so "replace this subnet" lists the four resources that hang off it.

It ships as a CLI (text, Markdown for pull request comments, JSON, SARIF for code scanning; `--fail-on` for CI) and as a web UI that runs entirely in the browser. An optional `--brief` asks Fireworks Nexus Auto for a short reviewer summary of the rule output; the reply may only refer to finding ids that exist and never changes the findings.

**What happens when you run it.** On the example plan (real Terraform 1.17 output for a 17-resource stack, applied to a local AWS mock): verdict block, 13 findings, 65 citations all verified, including the database replacement forced by `storage_encrypted`, two ports opened to the internet, an IAM policy widened to `s3:*` on `*`, a removed S3 public access block, four dependents of a replaced subnet, and an estimated +$1,749/month. On real upstream manifests (ingress-nginx 1.9.6 to 1.11.3) it reports the immutable Job template change that makes that upgrade fail unless the Jobs are deleted first.

**Limits a judge should know.** It is a rule engine with 43 rules; no finding does not mean no risk. Cost figures are order-of-magnitude estimates from a small built-in price table. The example plan comes from a local AWS mock, not a real account. Static references only; runtime dependencies are invisible. `--brief` has been run live on the two examples only. The Cloud SQL and Azure prices were written by a model and not checked against the providers' price lists.

## How Nexus was used

Coding agent OpenCode, connected with `nexus opencode on`, Nexus Auto restricted to Fireworks-hosted open models (`nexus auto --providers fireworks`). Nexus account ID: `jainbhavishya-y54oel`.

Five real features were written this way on 20 December 2026, unattended, one OpenCode session per task from the prompts in `nexus/TASKS.md`: SARIF output for GitHub code scanning; Terraform rules for a public EKS endpoint, a Lambda permission open to every principal, widened KMS key policies and disabled CloudTrail or GuardDuty; Kubernetes rules for removed Ingress TLS, re-enabled service account token mounting and loosened Pod Security labels; Cloud SQL and Azure VM price tables with a `--prices` override; and a live check of `--brief` against Nexus Auto. A script, not the agent, ran the typecheck and unit tests after each task and committed only on a pass; it also refused to label a commit as Nexus work unless OpenCode's own session record showed the Nexus provider. All five passed first time, 28 new tests, about eight minutes in total. The dashboard shows 3.95M tokens served by `deepseek-v4p1-flash-1214` and `glm-5p3`.

One concrete example: in task 5 the agent ran the reviewer brief against the live endpoint, saw that the model's JSON was cut off on the longer Kubernetes finding list, raised the token limit, tightened the prompt and added a regression test, without weakening the rule that unknown finding ids are rejected.

Then the diff was reviewed by hand and two defects in the agent's work were fixed in a separate commit: SARIF results paired a line number from the old file with the name of the new file, and the KMS rule flagged AWS's default key policy on every new key. NEXUS.md lists both.

The product also calls Nexus at run time: `--brief` sends the rule output to model `auto` and prints which model answered (`glm-5p3` and `deepseek-v4p1-flash-1214-ultrafast` on the two examples).

## AI assistance disclosure

The first version (rule engine, CLI, web UI, tests, examples, demo recorder) was written with the AI coding assistant Claude Code during the build window. The five features listed under "How Nexus was used" were written by open-weight models through OpenCode and Fireworks Nexus; the review of that work and the two fixes were done with Claude Code. The demo video is narrated by the builder in their own voice; no AI voiceover is used (the rules make one ineligible).

## Nexus usage proof

Two screenshots from account `jainbhavishya-y54oel` go in the private form: Analytics > Usage (dates, total tokens, model names) and Savings. The sessions map to commits `2018658`, `1ebfef4`, `d8ea8c9`, `53de478` and `6fa2b71`; `nexus/runs/` has one summary per session.
