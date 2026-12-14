## RiskLens review: BLOCK — needs explicit sign-off (risk 100/100)

**Terraform plan** · 3 create, 4 update, 5 replace, 1 delete, 4 unchanged · 5 critical, 3 high, 5 medium, 0 low · est. +$1,749.48/month

| # | Severity | Category | Resource | Finding |
|---|---|---|---|---|
| F01 | 🟥 critical | irreversible | `aws_db_instance.orders` | Stateful resource will be destroyed and recreated empty (aws_db_instance) |
| F02 | 🟥 critical | irreversible | `aws_dynamodb_table.sessions` | Stateful resource will be destroyed and recreated empty (aws_dynamodb_table) |
| F03 | 🟥 critical | iam | `aws_iam_role_policy_attachment.app_admin` | Managed policy AdministratorAccess attached to shop-prod-app |
| F04 | 🟥 critical | exposure | `aws_security_group.app` | Opens port 5432 (PostgreSQL) to the internet (0.0.0.0/0) |
| F05 | 🟥 critical | exposure | `aws_security_group.app` | Opens port 22 (SSH) to the internet (0.0.0.0/0) |
| F06 | 🟧 high | irreversible | `aws_db_instance.orders` | Deletion protection switched off (deletion_protection) |
| F07 | 🟧 high | iam | `aws_iam_role_policy.app` | IAM policy widened: allows s3:* on every resource |
| F08 | 🟧 high | exposure | `aws_s3_bucket_public_access_block.invoices` | S3 public access block removed |
| F09 | 🟨 medium | cost | `aws_db_instance.orders` | Estimated run-rate change +$1,749.48/month |
| F10 | 🟨 medium | availability | `aws_instance.app[0]` | Resource will be destroyed then recreated |
| F11 | 🟨 medium | availability | `aws_instance.app[1]` | Resource will be destroyed then recreated |
| F12 | 🟨 medium | blast-radius | `aws_subnet.private_a` | Replacing this resource touches 4 dependent resource(s) |
| F13 | 🟨 medium | availability | `aws_subnet.private_a` | Resource will be destroyed then recreated |

<details open><summary><b>F01 · CRITICAL · Stateful resource will be destroyed and recreated empty (aws_db_instance)</b></summary>

`aws_db_instance.orders` · rule `TF-REPLACE-STATEFUL`

Terraform plans to destroy and recreate aws_db_instance.orders. The data or identity it holds is not restored by re-applying. Replacement is forced by a change to `storage_encrypted`, which the provider cannot change in place. No final snapshot will be taken.

**Suggested:** Take and verify a backup, then migrate deliberately (snapshot-restore, import, or `moved`/`lifecycle` blocks) instead of letting the plan replace it.

**Evidence**

```text
plan.json#/resource_changes/0/change/actions = ["delete","create"]
plan.json#/resource_changes/0/change/replace_paths = [["storage_encrypted"]]  (attributes that force replacement)
plan.json#/resource_changes/0/change/before/storage_encrypted = false  (before: storage_encrypted)
plan.json#/resource_changes/0/change/after/storage_encrypted = true  (after: storage_encrypted)
plan.json#/resource_changes/0/change/after/skip_final_snapshot = true  (no final snapshot)
```

</details>

<details open><summary><b>F02 · CRITICAL · Stateful resource will be destroyed and recreated empty (aws_dynamodb_table)</b></summary>

`aws_dynamodb_table.sessions` · rule `TF-REPLACE-STATEFUL`

Terraform plans to destroy and recreate aws_dynamodb_table.sessions. The data or identity it holds is not restored by re-applying. Replacement is forced by a change to `hash_key`, which the provider cannot change in place.

**Suggested:** Take and verify a backup, then migrate deliberately (snapshot-restore, import, or `moved`/`lifecycle` blocks) instead of letting the plan replace it.

**Evidence**

```text
plan.json#/resource_changes/2/change/actions = ["delete","create"]
plan.json#/resource_changes/2/change/replace_paths = [["hash_key"]]  (attributes that force replacement)
plan.json#/resource_changes/2/change/before/hash_key = "session_id"  (before: hash_key)
plan.json#/resource_changes/2/change/after/hash_key = "sid"  (after: hash_key)
```

</details>

<details open><summary><b>F03 · CRITICAL · Managed policy AdministratorAccess attached to shop-prod-app</b></summary>

`aws_iam_role_policy_attachment.app_admin` · rule `TF-IAM-ADMIN`

aws_iam_role_policy_attachment.app_admin attaches arn:aws:iam::aws:policy/AdministratorAccess. Whatever can assume this identity gets that level of control over the account.

**Suggested:** Attach a policy scoped to the actions and resources this identity actually uses.

**Evidence**

```text
plan.json#/resource_changes/5/change/after/policy_arn = "arn:aws:iam::aws:policy/AdministratorAccess"
plan.json#/resource_changes/5/change/after/role = "shop-prod-app"
```

</details>

<details open><summary><b>F04 · CRITICAL · Opens port 5432 (PostgreSQL) to the internet (0.0.0.0/0)</b></summary>

`aws_security_group.app` · rule `TF-PUBLIC-INGRESS`

A new inbound rule allows tcp port 5432 (PostgreSQL) from 0.0.0.0/0. The previous version of this resource had no such rule.

**Suggested:** Restrict the source to known ranges, a VPN or a bastion security group.

**Evidence**

```text
plan.json#/resource_changes/13/change/after/ingress/1/cidr_blocks/0 = "0.0.0.0/0"  (source 0.0.0.0/0)
plan.json#/resource_changes/13/change/after/ingress/1/from_port = 5432
plan.json#/resource_changes/13/change/after/ingress/1/to_port = 5432
```

</details>

<details open><summary><b>F05 · CRITICAL · Opens port 22 (SSH) to the internet (0.0.0.0/0)</b></summary>

`aws_security_group.app` · rule `TF-PUBLIC-INGRESS`

A new inbound rule allows tcp port 22 (SSH) from 0.0.0.0/0. The previous version of this resource had no such rule.

**Suggested:** Restrict the source to known ranges, a VPN or a bastion security group.

**Evidence**

```text
plan.json#/resource_changes/13/change/after/ingress/2/cidr_blocks/0 = "0.0.0.0/0"  (source 0.0.0.0/0)
plan.json#/resource_changes/13/change/after/ingress/2/from_port = 22
plan.json#/resource_changes/13/change/after/ingress/2/to_port = 22
```

</details>

<details><summary><b>F06 · HIGH · Deletion protection switched off (deletion_protection)</b></summary>

`aws_db_instance.orders` · rule `TF-GUARD-REMOVED`

deletion_protection goes from true to false. After this apply nothing stops a later plan, or a console click, from destroying aws_db_instance.orders.

**Suggested:** Keep protection on unless the resource is being retired in a planned, backed-up step.

**Evidence**

```text
plan.json#/resource_changes/0/change/before/deletion_protection = true  (before)
plan.json#/resource_changes/0/change/after/deletion_protection = false  (after)
```

</details>

<details><summary><b>F07 · HIGH · IAM policy widened: allows s3:* on every resource</b></summary>

`aws_iam_role_policy.app` · rule `TF-IAM-WIDENED`

`policy` gains 1 permission(s) the previous document did not allow: Allow s3:* on * [Statement 0].

**Suggested:** Scope actions and resources to what the workload needs; prefer explicit ARNs and conditions over wildcards.

**Evidence**

```text
plan.json#/resource_changes/4/change/before/policy = "{\"Version\":\"2012-10-17\",\"Statement\":[{\"Action\":[\"s3:GetObject\",\"s3:PutObject\"],\"Effect\":\"Allow\",\"Resource\":\"arn:aws:s3:…  (policy before)
plan.json#/resource_changes/4/change/after/policy = "{\"Version\":\"2012-10-17\",\"Statement\":[{\"Action\":\"s3:*\",\"Effect\":\"Allow\",\"Resource\":\"*\"},{\"Action\":[\"dynamodb:GetItem\"…  (policy after)
```

</details>

<details><summary><b>F08 · HIGH · S3 public access block removed</b></summary>

`aws_s3_bucket_public_access_block.invoices` · rule `TF-PUBLIC-STORAGE`

The public access block on bucket shop-prod-invoices is deleted. Bucket policies and ACLs can then make objects public.

**Suggested:** Keep the public access block; serve public content through a CDN with origin access control instead.

**Evidence**

```text
plan.json#/resource_changes/12/change/actions = ["delete"]
plan.json#/resource_changes/12/change/before/block_public_acls = true  (current setting)
plan.json#/resource_changes/12/change/before/block_public_policy = true  (current setting)
plan.json#/resource_changes/12/change/before/ignore_public_acls = true  (current setting)
plan.json#/resource_changes/12/change/before/restrict_public_buckets = true  (current setting)
```

</details>

<details><summary><b>F09 · MEDIUM · Estimated run-rate change +$1,749.48/month</b></summary>

`aws_db_instance.orders` · rule `TF-COST`

aws_db_instance.orders: RDS db.t3.medium + 100 GB → RDS db.r5.xlarge Multi-AZ + 100 GB (+$688.94/mo); aws_instance.app[2]: new EC2 m5.2xlarge (+$280.32/mo); aws_instance.app[3]: new EC2 m5.2xlarge (+$280.32/mo); aws_instance.app[0]: EC2 t3.medium → EC2 m5.2xlarge (+$249.95/mo); aws_instance.app[1]: EC2 t3.medium → EC2 m5.2xlarge (+$249.95/mo). Estimate only: Indicative on-demand list prices (USD, us-east-1 / us-central1, 730 h/month) from a small built-in table. Excludes data transfer, requests, IOPS, licences, reserved or spot pricing, and anything not in the table. Treat as an order-of-magnitude estimate.

**Suggested:** Check the size and count are intended and that the budget owner knows.

**Evidence**

```text
plan.json#/resource_changes/0/change/before/instance_class = "db.t3.medium"  (before)
plan.json#/resource_changes/0/change/before/multi_az = false  (before)
plan.json#/resource_changes/0/change/before/allocated_storage = 100  (before)
plan.json#/resource_changes/0/change/after/instance_class = "db.r5.xlarge"  (after)
plan.json#/resource_changes/0/change/after/multi_az = true  (after)
plan.json#/resource_changes/0/change/after/allocated_storage = 100  (after)
plan.json#/resource_changes/8/change/after/instance_type = "m5.2xlarge"  (after)
plan.json#/resource_changes/9/change/after/instance_type = "m5.2xlarge"  (after)
plan.json#/resource_changes/6/change/before/instance_type = "t3.medium"  (before)
plan.json#/resource_changes/6/change/after/instance_type = "m5.2xlarge"  (after)
plan.json#/resource_changes/7/change/before/instance_type = "t3.medium"  (before)
plan.json#/resource_changes/7/change/after/instance_type = "m5.2xlarge"  (after)
```

</details>

<details><summary><b>F10 · MEDIUM · Resource will be destroyed then recreated</b></summary>

`aws_instance.app[0]` · rule `TF-REPLACE`

The old resource is destroyed before its replacement exists, so anything using it is interrupted, and its ID and addresses change. Replacement is forced by a change to `subnet_id`, which the provider cannot change in place.

**Evidence**

```text
plan.json#/resource_changes/6/change/actions = ["delete","create"]
plan.json#/resource_changes/6/change/replace_paths = [["subnet_id"]]  (attributes that force replacement)
plan.json#/resource_changes/6/change/before/subnet_id = "subnet-5b8da614fb57809d4"  (before: subnet_id)
```

</details>

<details><summary><b>F11 · MEDIUM · Resource will be destroyed then recreated</b></summary>

`aws_instance.app[1]` · rule `TF-REPLACE`

The old resource is destroyed before its replacement exists, so anything using it is interrupted, and its ID and addresses change. Replacement is forced by a change to `subnet_id`, which the provider cannot change in place.

**Evidence**

```text
plan.json#/resource_changes/7/change/actions = ["delete","create"]
plan.json#/resource_changes/7/change/replace_paths = [["subnet_id"]]  (attributes that force replacement)
plan.json#/resource_changes/7/change/before/subnet_id = "subnet-5b8da614fb57809d4"  (before: subnet_id)
```

</details>

<details><summary><b>F12 · MEDIUM · Replacing this resource touches 4 dependent resource(s)</b></summary>

`aws_subnet.private_a` · rule `TF-BLAST-RADIUS`

4 resource(s) reference aws_subnet.private_a directly or through another resource: aws_db_subnet_group.orders (update in this plan), aws_instance.app (replace/create in this plan), aws_lb.public (update in this plan), aws_db_instance.orders (replace in this plan). Dependents are re-pointed, updated or recreated when the new resource gets a new ID; any that Terraform cannot move in place will see downtime.

**Suggested:** Confirm each dependent can follow the new ID without an outage, or split the change so the shared resource is migrated first.

**Evidence**

```text
plan.json#/resource_changes/14/change/actions = ["delete","create"]
plan.json#/configuration/root_module/resources/1/expressions/subnet_ids/references = ["aws_subnet.private_a.id","aws_subnet.private_a","aws_subnet.private_b.id","aws_subnet.private_b"]  (aws_db_subnet_group.orders references aws_subnet.private_a.id)
plan.json#/configuration/root_module/resources/6/expressions/subnet_id/references = ["aws_subnet.private_a.id","aws_subnet.private_a"]  (aws_instance.app references aws_subnet.private_a.id)
plan.json#/configuration/root_module/resources/7/expressions/subnets/references = ["aws_subnet.private_a.id","aws_subnet.private_a","aws_subnet.private_b.id","aws_subnet.private_b"]  (aws_lb.public references aws_subnet.private_a.id)
plan.json#/configuration/root_module/resources/0/expressions/db_subnet_group_name/references = ["aws_db_subnet_group.orders.name","aws_db_subnet_group.orders"]  (aws_db_instance.orders references aws_db_subnet_group.orders.name)
```

</details>

<details><summary><b>F13 · MEDIUM · Resource will be destroyed then recreated</b></summary>

`aws_subnet.private_a` · rule `TF-REPLACE`

The old resource is destroyed before its replacement exists, so anything using it is interrupted, and its ID and addresses change. Replacement is forced by a change to `cidr_block`, which the provider cannot change in place.

**Evidence**

```text
plan.json#/resource_changes/14/change/actions = ["delete","create"]
plan.json#/resource_changes/14/change/replace_paths = [["cidr_block"]]  (attributes that force replacement)
plan.json#/resource_changes/14/change/before/cidr_block = "10.20.1.0/24"  (before: cidr_block)
plan.json#/resource_changes/14/change/after/cidr_block = "10.20.16.0/20"  (after: cidr_block)
```

</details>

### Cost estimate

| Resource | Change | Before | After | Delta /mo |
|---|---|---:|---:|---:|
| `aws_db_instance.orders` | RDS db.t3.medium + 100 GB → RDS db.r5.xlarge Multi-AZ + 100 GB | $64.06 | $753.00 | +$688.94 |
| `aws_instance.app[0]` | EC2 t3.medium → EC2 m5.2xlarge | $30.37 | $280.32 | +$249.95 |
| `aws_instance.app[1]` | EC2 t3.medium → EC2 m5.2xlarge | $30.37 | $280.32 | +$249.95 |
| `aws_instance.app[2]` | new EC2 m5.2xlarge | $0.00 | $280.32 | +$280.32 |
| `aws_instance.app[3]` | new EC2 m5.2xlarge | $0.00 | $280.32 | +$280.32 |
| **Total** | | | | **+$1,749.48** |

_Indicative on-demand list prices (USD, us-east-1 / us-central1, 730 h/month) from a small built-in table. Excludes data transfer, requests, IOPS, licences, reserved or spot pricing, and anything not in the table. Treat as an order-of-magnitude estimate._

### Notes

- 7 resource(s) changed outside Terraform since the last apply (resource_drift); the plan may revert those changes.

<sub>Generated by RiskLens 0.1.0. Every finding cites the input; re-check with `risklens verify`.</sub>
