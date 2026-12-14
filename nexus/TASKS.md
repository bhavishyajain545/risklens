# Tasks to run through OpenCode + Fireworks Nexus

Each section below is one prompt. `nexus/run_tasks.sh` feeds them to OpenCode one at a time (routed through Nexus Auto, Fireworks-hosted open models only), runs the typecheck and the unit tests itself after each, commits a task only if they pass, and stops at the first failure. See NEXUS.md for setup and status.

To run one by hand instead, paste a section into the OpenCode TUI, then run `npm run typecheck && npm test` and the browser tests before committing.

## 1. SARIF output

Read README.md, src/core/types.ts, src/core/render.ts and src/cli.ts. Add `--format sarif` to the CLI: a `renderSarif(review, artifactUri)` function in src/core/render.ts producing SARIF 2.1.0 with one rule per ruleId, one result per finding, level mapped from severity (critical and high: error, medium: warning, low and info: note), and for Kubernetes findings a physical location using the evidence file and line. Add vitest tests in tests/ that validate the structure and the severity mapping on both examples. Do not change existing behaviour. Run `npm run typecheck` and `npm test` and fix any failure.

## 2. More Terraform rules

Read src/core/terraform/index.ts and tests/terraform.test.ts. Add rules, each with before/after comparison so only new risk is reported, each citing evidence through `ctx.cite`: (a) aws_eks_cluster vpc_config endpoint_public_access true with public_access_cidrs containing 0.0.0.0/0; (b) aws_lambda_permission with principal "*" and no source_arn or source_account; (c) aws_kms_key policy widening (reuse policyWidening); (d) aws_cloudtrail is_multi_region_trail or enable_logging switched off, aws_guardduty_detector enable switched off. Add positive and negative tests for each using the helpers in tests/helpers.ts. Update the table in README.md. Run typecheck and tests.

## 3. More Kubernetes rules

Read src/core/k8s/index.ts and tests/k8s.test.ts. Add rules with before/after comparison and cited evidence: (a) Ingress spec.tls removed or a host dropped from tls; (b) automountServiceAccountToken switched from false to true on a workload or ServiceAccount; (c) Namespace label pod-security.kubernetes.io/enforce loosened (restricted to baseline or privileged, baseline to privileged) or removed. Add positive and negative tests. Update README.md. Run typecheck and tests.

## 4. Price table

Read src/core/terraform/cost.ts. Add indicative monthly prices for google_sql_database_instance tiers and azurerm_linux_virtual_machine / azurerm_windows_virtual_machine sizes (a dozen common ones each), clearly marked indicative. Add a `--prices <file.json>` CLI option that merges a user table over the built-in one, with a test. Unknown sizes must stay unpriced and counted in the note. Update README.md.

## 5. Live brief

With FIREWORKS_API_KEY set from the Nexus account, run `node dist/cli.js plan examples/terraform/shop/plan.json --brief` and the Kubernetes example with `--brief`. If the reply is rejected by parseBrief in src/llm.ts, show the raw reply, decide whether the prompt or the parser is wrong, fix it without weakening the rule that unknown finding ids are rejected, and add a regression test. Record the serving model printed in the output in NEXUS.md and remove the "tested against a local stub only" limit from README.md if it now holds live.
