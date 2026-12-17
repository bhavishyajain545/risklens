# RiskLens: submission text (Fireworks Ultra-fast Buildathon)

Submit from the participant dashboard by Sunday 20 December 2026, 8:59 PM PST (Monday 21 December, 10:29 IST). The form asks for one description of up to 180 characters, a public GitHub repository, a demo, how Nexus was used, and two redacted Nexus screenshots: Analytics > Usage, then Savings. Fields marked TODO must be filled from real Nexus use; do not submit while any remain.

**Project name:** RiskLens

**One line:** A risk-ranked review of Terraform plans and Kubernetes manifest diffs in which every finding cites the input and every citation is re-checked.

**Description for the form (177 characters):** Ranks the risky changes in a Terraform plan or Kubernetes diff: data loss, IAM widening, exposure, blast radius. Every finding cites the input, and every citation is re-checked.

**Track:** Indie. **Builder:** Bhavishya Jain (solo). **Coding agent:** OpenCode. **Nexus model option:** Nexus Auto, open-weight models only.

**Repository:** https://github.com/bhavishyajain545/risklens
**Live demo:** https://bhavishyajain545.github.io/risklens/
**Demo video:** TODO (own-voice recording: read demo/voice-script.md, run demo/make_video.py, add the Nexus segment)

## Project overview

**Intended user.** The engineer who approves infrastructure pull requests: a platform or DevOps lead reading a `terraform plan` or a Kubernetes diff before it reaches production.

**Problem.** Plans and diffs are long and flat. "Must be replaced" looks the same for a production database as for a launch template. A one-line change that turns on storage encryption reads as an improvement; the plan for it destroys the database, and the same pull request quietly switches off deletion protection and the final snapshot so the apply goes through. Reviewers skim, and the costly mistakes are the ones that look routine. Policy linters answer "does this violate a rule"; they do not answer "what in this particular change should I look at first, and where is the proof".

**Approach.** RiskLens reads the plan JSON (or the manifests before and after) and ranks what the change does in five categories: irreversible operations, IAM widening, exposure, blast radius and cost. Three design decisions:

1. Findings are about the change, not the state. Policies are compared statement by statement with the previous version, ingress rules with the previous rules, so only new risk is reported.
2. Every finding carries citations as data: a JSON pointer into the plan, or file, line and pointer into the manifest, plus the value found there. The engine cannot emit a finding without one, the CLI re-resolves every citation before printing, and `risklens verify` repeats that check on a saved review.
3. Blast radius comes from the plan's own reference graph, including references through module inputs and outputs, so "replace this subnet" lists the four resources that hang off it.

It ships as a CLI (text, Markdown for pull request comments, JSON; `--fail-on` for CI) and as a web UI that runs entirely in the browser. An optional `--brief` asks Fireworks Nexus Auto for a short reviewer summary of the rule output; the reply may only refer to finding ids that exist and never changes the findings.

**What happens when you run it.** On the example plan (real Terraform 1.17 output for a 17-resource stack, applied to a local AWS mock): verdict block, 13 findings, 65 citations all verified, including the database replacement forced by `storage_encrypted`, two ports opened to the internet, an IAM policy widened to `s3:*` on `*`, a removed S3 public access block, four dependents of a replaced subnet, and an estimated +$1,749/month. On real upstream manifests (ingress-nginx 1.9.6 to 1.11.3) it reports the immutable Job template change that makes that upgrade fail unless the Jobs are deleted first.

**Limits a judge should know.** It is a rule engine with about forty patterns; no finding does not mean no risk. Cost figures are order-of-magnitude estimates from a small built-in price table. The example plan comes from a local AWS mock, not a real account. Static references only; runtime dependencies are invisible. `--brief` has been tested against a local stub of the API only. TODO: update after task 5 in NEXUS.md.

## How Nexus was used

TODO. Write this from NEXUS.md after the work is done: which tasks went through OpenCode with Nexus Auto, which models served them, what the dashboard shows, and one concrete example. As of 14 December 2026 nothing has gone through Nexus and the first version was written with Claude Code directly; say so in the AI-assistance disclosure either way.

## AI assistance disclosure

The first version (rule engine, CLI, web UI, tests, examples, demo recorder) was written with the AI coding assistant Claude Code during the build window. TODO: add the Nexus-routed work. The demo video is narrated by the builder in their own voice; no AI voiceover is used (the rules make one ineligible).

## Nexus usage proof

TODO: two redacted screenshots from the registered account, Analytics > Usage and Savings, plus a note linking the sessions to the commits listed in NEXUS.md.
