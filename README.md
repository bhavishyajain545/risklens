# RiskLens

**What could this change break? Ranked, with the evidence.**

RiskLens reads a Terraform plan or a Kubernetes manifest diff and writes the review a careful senior engineer would: what is irreversible, what widens access, what is newly exposed, what else gets hit, and roughly what it costs. Every finding cites the exact place in your input, and every citation is re-resolved against that input before the review is shown.

It is a CLI for pull requests and CI, and a small web UI that runs entirely in the browser.

- Live demo: https://bhavishyajain545.github.io/risklens/ (click **Try the example**; nothing is uploaded)
- Built for the Fireworks Ultra-fast Buildathon (Indie track, 14-20 December 2026). See [How this was built](#how-this-was-built).

![RiskLens reviewing a Terraform plan](docs/terraform.png)

## Who it is for

The person who has to approve an infrastructure pull request. `terraform plan` prints 600 lines in which "must be replaced" for a production database looks exactly like "must be replaced" for a launch template. A Kubernetes diff shows that `privileged: true` appeared, but not that the PersistentVolumeClaim removed forty lines later is still mounted. Reviewers skim, and the expensive mistakes are the ones that read as routine.

RiskLens does not try to be a policy engine with a thousand rules. It answers one question, "where should I look first, and why", and proves each answer.

## Try it

```bash
git clone https://github.com/bhavishyajain545/risklens && cd risklens
npm install            # also builds the CLI into dist/

# A real plan: Terraform 1.17 against a local AWS mock, 17 resources, 8 add / 4 change / 6 destroy
node dist/cli.js plan examples/terraform/shop/plan.json

# A Kubernetes change: manifests before and after (files or directories)
node dist/cli.js k8s examples/k8s/before.yaml examples/k8s/after.yaml

# Web UI
npm run web:dev        # http://localhost:5173
```

On your own change:

```bash
terraform plan -out=tfplan && terraform show -json tfplan > plan.json
risklens plan plan.json --format md --out review.md --fail-on critical

git show main:k8s/app.yaml > before.yaml
risklens k8s before.yaml k8s/app.yaml
helm template ./chart -f values-prod.yaml > after.yaml    # rendered output works too
```

Output for the example plan (shortened):

```text
RiskLens  BLOCK — needs explicit sign-off  risk 100/100
Terraform plan: 3 create, 4 update, 5 replace, 1 delete, 4 unchanged
Findings: 5 critical, 3 high, 5 medium, 0 low, 0 info   Cost: +$1,749.48/month (estimate)

F01 CRITICAL Stateful resource will be destroyed and recreated empty (aws_db_instance)
    aws_db_instance.orders  [irreversible · TF-REPLACE-STATEFUL]
    Terraform plans to destroy and recreate aws_db_instance.orders. The data or identity it holds is
    not restored by re-applying. Replacement is forced by a change to `storage_encrypted`, which the
    provider cannot change in place. No final snapshot will be taken.
      ↳ plan.json#/resource_changes/0/change/actions = ["delete","create"]
      ↳ plan.json#/resource_changes/0/change/replace_paths = [["storage_encrypted"]]
      ↳ plan.json#/resource_changes/0/change/before/storage_encrypted = false
      ↳ plan.json#/resource_changes/0/change/after/storage_encrypted = true
      ↳ plan.json#/resource_changes/0/change/after/skip_final_snapshot = true
```

In that pull request someone "turned on encryption". The diff is one line. The plan destroys the orders database. Full reports: [Terraform](examples/terraform/shop/review.md), [Kubernetes](examples/k8s/review.md).

## Evidence you can check

A finding is only as good as its citation, so citations are data, not prose:

- Terraform: an RFC 6901 JSON pointer into the plan plus the value found there, e.g. `/resource_changes/13/change/after/ingress/2/cidr_blocks/0 = "0.0.0.0/0"`.
- Kubernetes: side (`before` / `after`), file and line, a pointer into the object, and the value.

The rule engine refuses to emit a finding without evidence. Before printing, the CLI re-resolves every pointer against the original input and exits 3 if one does not hold. `risklens verify review.json --plan plan.json` repeats the check on a saved review, so a reviewer (or a CI job) can confirm a report matches the plan it claims to describe. The web UI shows the same check as a tick on each citation.

Values Terraform marks sensitive and Kubernetes Secret data are never echoed.

## What it looks for

| Category | Terraform plan | Kubernetes diff |
|---|---|---|
| Irreversible | delete or replace of stateful types (databases, buckets, volumes, keys, DNS zones, clusters; AWS, GCP, Azure), with the attribute that forces the replacement; deletion protection, backups, final snapshot, versioning switched off; `force_destroy` switched on | removed Namespace (and what lives in it), CRD, PVC or PV (and who still mounts it), StatefulSet |
| IAM widening | policy documents compared statement by statement against the previous version: new wildcard actions, `Resource: *`, public principals, dropped conditions, removed Deny; admin managed policies; broad GCP and Azure roles; KMS key policies; Lambda permissions with a wildcard principal and no source restriction | new Role/ClusterRole rules (wildcards, secrets, escalate/bind/impersonate); bindings to cluster-admin or to anonymous subjects |
| Exposure | new ingress from `0.0.0.0/0` or `::/0` (ranked by port), databases made public, EKS API endpoint opened to `0.0.0.0/0`, S3 public access block removed, public ACLs, `allUsers`, CloudTrail logging or multi-region coverage and GuardDuty detectors switched off | privileged containers, dangerous capabilities, host namespaces, hostPath mounts, Services switched to LoadBalancer or NodePort, removed NetworkPolicy, source ranges dropped, removed Ingress TLS (or a host dropped from it), `automountServiceAccountToken` switched on, Namespace Pod Security `enforce` label loosened or removed |
| Blast radius | dependents of anything destroyed or replaced, from the plan's own reference graph (follows module inputs and outputs) | workloads that consume a changed or removed ConfigMap, Secret, PVC |
| Cost | monthly delta for common compute, database, cache, NAT, load balancer and disk types (including Cloud SQL tiers and Azure Linux/Windows VM sizes) | delta from replicas x resource requests, LoadBalancers, volumes |
| Availability | delete-then-create replacements, deletions | immutable field edits, scale to zero or to one, removed probes and limits, `Recreate` strategy, mutable image tags |

"New" always means compared with before: an HTTPS port that was already open, or a container that was already privileged, is not reported again.

Verdict: any critical finding blocks; any high finding asks for a careful review; medium findings ask for a review; otherwise low risk. The 0-100 score compounds findings but never changes the verdict on its own, so twelve routine replacements do not add up to a block.

## Limits, stated plainly

- It is a rule engine with roughly forty patterns. No finding does not mean no risk.
- Cost figures come from a small built-in table of indicative on-demand list prices (us-east-1 / us-central1 / Azure East US) and, for Kubernetes, from resource requests at flat rates. They are order-of-magnitude estimates; Cloud SQL and Azure VM entries in particular are clearly indicative, and Azure Windows includes only an approximate licence uplift. Sizes that are not in the table are left out and counted in a note, not guessed. Use a pricing tool for real numbers, or overlay your own table with `--prices` below.
- Blast radius for Terraform comes from static references in the plan's `configuration` block. References to a module output are linked to every resource in that module, which over-counts. Dependencies that exist only at runtime (an app that reads a bucket by name) are invisible.
- IAM comparison understands AWS-style policy JSON. It does not evaluate permission boundaries, SCPs or resource policies on the other side.
- Policies and attributes that are "known after apply" cannot be reviewed; the report says which ones.
- Kubernetes input is plain YAML manifests. Helm and Kustomize work once rendered. Objects are matched by kind, namespace and name.
- The example plan was produced by real Terraform against [moto](https://github.com/getmoto/moto), a local AWS mock, not a real AWS account. `resource_drift` entries in it are an artefact of the mock.

## Optional: your own prices

`--prices <file.json>` merges a user table of monthly USD prices over the built-in one for `risklens plan`. Keys are Terraform resource types and values are size -> monthly USD; sizes you omit keep their built-in price, and unknown sizes stay unpriced and counted in the note.

```bash
risklens plan plan.json --prices prices.json
```

```json
{
  "aws_instance": { "m8g.xlarge": 210.0 },
  "google_sql_database_instance": { "db-custom-2-7680": 105.0 },
  "azurerm_linux_virtual_machine": { "Standard_D32s_v5": 1120.0 },
  "azurerm_windows_virtual_machine": { "Standard_D32s_v5": 1560.0 }
}
```

## Optional: a reviewer brief from a model

```bash
FIREWORKS_API_KEY=... risklens plan plan.json --brief
```

`--brief` sends the rule output (finding ids, titles, details; never the raw plan) to Fireworks with model `auto` (Nexus Auto) and asks for a 90-word summary and up to five questions the author should answer before merge. The reply must be JSON, may only refer to finding ids that exist, and anything else is discarded. The findings, ranking and verdict never depend on the model. `RISKLENS_MODEL` and `RISKLENS_BASE_URL` override the model and endpoint.

## Use it in CI

[examples/github-action.yml](examples/github-action.yml) plans, reviews, comments the Markdown report on the pull request, and fails the job on critical findings.

`--format sarif` writes SARIF 2.1.0 for GitHub code scanning: one result per finding, located at the cited file and line for Kubernetes manifests (in the before file when the cited object was removed) and at the plan file for Terraform.

```bash
risklens k8s before.yaml k8s/app.yaml --format sarif --out risklens.sarif
```

Exit codes: `0` ok, `1` `--fail-on` threshold reached, `2` bad input or usage, `3` a citation failed verification.

## Tests

```bash
npm test          # 102 unit and CLI tests (vitest)
npm run e2e       # 9 browser tests (Playwright; PW_CHANNEL=msedge uses an installed browser)
bash nexus/test_run_tasks.sh   # Linux/WSL: 19 checks on the unattended agent runner, with a fake agent
```

The suite checks the planted risks in both examples, the negatives (unchanged, narrowed, reordered, already-present), the reverse direction of the Kubernetes change, hostile shapes (nulls, wrong types, BOM, CRLF, `kind: List`), secret redaction, and that a tampered review fails `verify`. `examples/terraform/make-plan.sh` regenerates the plan with Terraform and moto.

## How this was built

Honest account, because the buildathon rules ask for one:

- Everything in this repository was written during the event window, starting 14 December 2026. There is no prior code.
- The first version (rule engine, CLI, web UI, tests, examples) was written with an AI coding assistant, Claude Code, working directly. That part did **not** go through Fireworks Nexus.
- On 20 December 2026 five features (SARIF output, four Terraform rule groups, three Kubernetes rule groups, the Cloud SQL and Azure price tables with `--prices`, and the live `--brief` check) were written by OpenCode routed through Fireworks Nexus Auto, restricted to Fireworks-hosted open models. Each is its own commit (`git log --grep "^Task "`). Two defects found in review of that work were then fixed by hand. [NEXUS.md](NEXUS.md) has the record: prompts, run summaries, models, and what was corrected.
- Third-party code: the npm packages in `package.json` (yaml, React, Vite, Tailwind CSS, Motion, Lucide, Vitest, Playwright, tsup). Example infrastructure is fictional.

## Licence

MIT
