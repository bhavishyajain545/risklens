## RiskLens review: BLOCK — needs explicit sign-off (risk 100/100)

**Kubernetes manifest diff** · 1 create, 5 update, 0 replace, 2 delete, 5 unchanged · 5 critical, 4 high, 4 medium, 0 low · est. +$327.80/month

| # | Severity | Category | Resource | Finding |
|---|---|---|---|---|
| F01 | 🟥 critical | iam | `ClusterRole/-/shop-api` | ClusterRole gains every verb on every resource in every API group |
| F02 | 🟥 critical | iam | `ClusterRoleBinding/-/shop-debug` | cluster-admin bound to ServiceAccount:shop/default cluster-wide |
| F03 | 🟥 critical | exposure | `Deployment/shop/api` | Mounts host path /var/run/docker.sock |
| F04 | 🟥 critical | exposure | `Deployment/shop/api` | Container api runs privileged |
| F05 | 🟥 critical | irreversible | `PersistentVolumeClaim/shop/uploads` | PersistentVolumeClaim uploads is removed |
| F06 | 🟧 high | availability | `Deployment/shop/worker` | Replicas 4 → 0 |
| F07 | 🟧 high | exposure | `NetworkPolicy/shop/postgres-from-api-only` | NetworkPolicy postgres-from-api-only is removed |
| F08 | 🟧 high | exposure | `Service/shop/api` | Service type changes ClusterIP → LoadBalancer |
| F09 | 🟧 high | availability | `StatefulSet/shop/postgres` | Immutable field changed: spec.volumeClaimTemplates |
| F10 | 🟨 medium | cost | `Deployment/shop/api` | Estimated run-rate change +$327.80/month (from resource requests) |
| F11 | 🟨 medium | availability | `Deployment/shop/api` | Container api uses a mutable image tag (registry.example/shop/api) |
| F12 | 🟨 medium | availability | `Deployment/shop/api` | readinessProbe removed from container api |
| F13 | 🟨 medium | exposure | `Deployment/shop/api` | Container api may now run as root |

<details open><summary><b>F01 · CRITICAL · ClusterRole gains every verb on every resource in every API group</b></summary>

`ClusterRole/-/shop-api` · rule `K8S-RBAC-WIDENED`

rules[1] is new compared with the before manifests: verbs [*] on resources [*] in apiGroups [*]. It applies cluster-wide wherever the role is bound.

**Suggested:** List the exact verbs and resources the workload needs.

**Evidence**

```text
after:164 #/rules/1 = {"apiGroups":["*"],"resources":["*"],"verbs":["*"]}
```

</details>

<details open><summary><b>F02 · CRITICAL · cluster-admin bound to ServiceAccount:shop/default cluster-wide</b></summary>

`ClusterRoleBinding/-/shop-debug` · rule `K8S-RBAC-BINDING`

ClusterRoleBinding shop-debug grants role cluster-admin to new subject(s): ServiceAccount:shop/default.

**Suggested:** Bind a narrowly scoped Role in the namespaces that need it.

**Evidence**

```text
after:186 #/roleRef = {"apiGroup":"rbac.authorization.k8s.io","kind":"ClusterRole","name":"cluster-admin"}
after:190 #/subjects = [{"kind":"ServiceAccount","name":"default","namespace":"shop"}]
```

</details>

<details open><summary><b>F03 · CRITICAL · Mounts host path /var/run/docker.sock</b></summary>

`Deployment/shop/api` · rule `K8S-HOSTPATH`

/var/run/docker.sock gives the pod control of the node (container runtime socket, host filesystem or kernel interfaces).

**Evidence**

```text
after:60 #/spec/template/spec/volumes/1/hostPath/path = "/var/run/docker.sock"
```

</details>

<details open><summary><b>F04 · CRITICAL · Container api runs privileged</b></summary>

`Deployment/shop/api` · rule `K8S-PRIVILEGED`

A privileged container has root on the node: all capabilities, all devices, no seccomp or AppArmor confinement.

**Suggested:** Grant the specific capability needed instead of privileged: true.

**Evidence**

```text
after:48 #/spec/template/spec/containers/0/securityContext/privileged = true
```

</details>

<details open><summary><b>F05 · CRITICAL · PersistentVolumeClaim uploads is removed</b></summary>

`PersistentVolumeClaim/shop/uploads` · rule `K8S-DELETE-STATEFUL`

With the default Delete reclaim policy the underlying volume and its data are destroyed with the claim. Still referenced after the change by: Deployment/shop/api.

**Suggested:** Snapshot or back up the volume and check the StorageClass reclaim policy before removing it.

**Evidence**

```text
before:127 #/kind = "PersistentVolumeClaim"  (present before, absent after)
before:129 #/metadata/name = "uploads"
before:135 #/spec/resources/requests/storage = "20Gi"
after:55 #/spec/template/spec/volumes = [{"name":"uploads","persistentVolumeClaim":{"claimName":"uploads"}},{"name":"docker","hostPath":{"path":"/var/run/docker.sock"}}]  (Deployment/shop/api still mounts it)
```

</details>

<details><summary><b>F06 · HIGH · Replicas 4 → 0</b></summary>

`Deployment/shop/worker` · rule `K8S-SCALE-DOWN`

Scaling to zero stops the workload entirely.

**Evidence**

```text
before:68 #/spec/replicas = 4  (before)
after:68 #/spec/replicas = 0  (after)
```

</details>

<details><summary><b>F07 · HIGH · NetworkPolicy postgres-from-api-only is removed</b></summary>

`NetworkPolicy/shop/postgres-from-api-only` · rule `K8S-NETPOL-REMOVED`

Pods it selected fall back to whatever other policies allow; with no remaining policy, all traffic to them is allowed.

**Evidence**

```text
before:151 #/kind = "NetworkPolicy"  (present before, absent after)
before:153 #/metadata/name = "postgres-from-api-only"
before:157 #/spec/podSelector = {"matchLabels":{"app":"postgres"}}  (pods that lose the policy)
```

</details>

<details><summary><b>F08 · HIGH · Service type changes ClusterIP → LoadBalancer</b></summary>

`Service/shop/api` · rule `K8S-SERVICE-EXPOSED`

The cloud provider provisions a load balancer with a public address unless an internal annotation is set, and it adds a monthly charge.

**Suggested:** Use an Ingress or an internal load balancer, or set loadBalancerSourceRanges.

**Evidence**

```text
before:143 #/spec/type = "ClusterIP"  (before)
after:132 #/spec/type = "LoadBalancer"  (after)
```

</details>

<details><summary><b>F09 · HIGH · Immutable field changed: spec.volumeClaimTemplates</b></summary>

`StatefulSet/shop/postgres` · rule `K8S-IMMUTABLE-FIELD`

The API server rejects updates to spec.volumeClaimTemplates on a StatefulSet. The apply fails, or tooling configured to force/replace deletes and recreates the StatefulSet (all pods restart; volumes are re-bound only if claim names still match).

**Suggested:** Create a new object under a new name and migrate, rather than editing the immutable field in place.

**Evidence**

```text
before:118 #/spec/volumeClaimTemplates = [{"metadata":{"name":"data"},"spec":{"accessModes":["ReadWriteOnce"],"resources":{"requests":{"storage":"50Gi"}}}}]  (before)
after:118 #/spec/volumeClaimTemplates = [{"metadata":{"name":"data"},"spec":{"accessModes":["ReadWriteOnce"],"resources":{"requests":{"storage":"200Gi"}}}}]  (after)
```

</details>

<details><summary><b>F10 · MEDIUM · Estimated run-rate change +$327.80/month (from resource requests)</b></summary>

`Deployment/shop/api` · rule `K8S-COST`

Deployment/shop/api: 3 x (0.5 vCPU, 0.5 GiB) → 6 x (2 vCPU, 4 GiB) (+$324.00/mo); Deployment/shop/worker: 4 x (0.25 vCPU, 0.25 GiB) → 0 x (0.25 vCPU, 0.25 GiB) (-$27.20/mo); Service/shop/api: ClusterIP Service → LoadBalancer Service (+$18.00/mo); StatefulSet/shop/postgres: 1 x (1 vCPU, 2 GiB, 50 GiB disk) → 1 x (1 vCPU, 2 GiB, 200 GiB disk) (+$15.00/mo); PersistentVolumeClaim/shop/uploads: removed 20 GiB volume (-$2.00/mo). Estimate only: Indicative rates: $24 per requested vCPU-month, $3.20 per requested GiB-month (roughly a general-purpose on-demand node), $18 per LoadBalancer Service-month, $0.10 per GiB-month of persistent volume. Based on resource requests, not real usage; DaemonSets and autoscaling are not modelled.

**Evidence**

```text
before:22 #/spec/replicas = 3  (before)
after:22 #/spec/replicas = 6  (after)
before:46 #/spec/template/spec/containers/0/resources/requests = {"cpu":"500m","memory":"512Mi"}  (before)
after:42 #/spec/template/spec/containers/0/resources/requests = {"cpu":"2","memory":"4Gi"}  (after)
before:68 #/spec/replicas = 4  (before)
after:68 #/spec/replicas = 0  (after)
before:85 #/spec/template/spec/containers/0/resources/requests = {"cpu":"250m","memory":"256Mi"}  (before)
after:85 #/spec/template/spec/containers/0/resources/requests = {"cpu":"250m","memory":"256Mi"}  (after)
before:143 #/spec/type = "ClusterIP"  (before)
after:132 #/spec/type = "LoadBalancer"  (after)
before:98 #/spec/replicas = 1  (before)
after:98 #/spec/replicas = 1  (after)
before:112 #/spec/template/spec/containers/0/resources/requests = {"cpu":"1","memory":"2Gi"}  (before)
after:112 #/spec/template/spec/containers/0/resources/requests = {"cpu":"1","memory":"2Gi"}  (after)
before:135 #/spec/resources/requests/storage = "20Gi"  (before)
```

</details>

<details><summary><b>F11 · MEDIUM · Container api uses a mutable image tag (registry.example/shop/api)</b></summary>

`Deployment/shop/api` · rule `K8S-IMAGE-MUTABLE`

An untagged or :latest image means the running code can change on any pod restart, and a rollback is not reproducible.

**Suggested:** Pin a version tag or, better, a digest.

**Evidence**

```text
after:34 #/spec/template/spec/containers/0/image = "registry.example/shop/api"
before:34 #/spec/template/spec/containers/0/image = "registry.example/shop/api:1.14.2"  (before)
```

</details>

<details><summary><b>F12 · MEDIUM · readinessProbe removed from container api</b></summary>

`Deployment/shop/api` · rule `K8S-PROBE-REMOVED`

Pods receive traffic as soon as they start, ready or not; bad rollouts are no longer held back.

**Evidence**

```text
before:41 #/spec/template/spec/containers/0/readinessProbe = {"httpGet":{"path":"/healthz","port":8080}}  (present before, absent after)
after:33 #/spec/template/spec/containers/0/name = "api"
```

</details>

<details><summary><b>F13 · MEDIUM · Container api may now run as root</b></summary>

`Deployment/shop/api` · rule `K8S-RUN-AS-ROOT`

runAsNonRoot was true and is no longer set.

**Evidence**

```text
before:52 #/spec/template/spec/containers/0/securityContext = {"runAsNonRoot":true,"allowPrivilegeEscalation":false}  (before)
after:33 #/spec/template/spec/containers/0/name = "api"
```

</details>

### Cost estimate

| Resource | Change | Before | After | Delta /mo |
|---|---|---:|---:|---:|
| `Deployment/shop/api` | 3 x (0.5 vCPU, 0.5 GiB) → 6 x (2 vCPU, 4 GiB) | $40.80 | $364.80 | +$324.00 |
| `Deployment/shop/worker` | 4 x (0.25 vCPU, 0.25 GiB) → 0 x (0.25 vCPU, 0.25 GiB) | $27.20 | $0.00 | -$27.20 |
| `StatefulSet/shop/postgres` | 1 x (1 vCPU, 2 GiB, 50 GiB disk) → 1 x (1 vCPU, 2 GiB, 200 GiB disk) | $35.40 | $50.40 | +$15.00 |
| `PersistentVolumeClaim/shop/uploads` | removed 20 GiB volume | $2.00 | $0.00 | -$2.00 |
| `Service/shop/api` | ClusterIP Service → LoadBalancer Service | $0.00 | $18.00 | +$18.00 |
| **Total** | | | | **+$327.80** |

_Indicative rates: $24 per requested vCPU-month, $3.20 per requested GiB-month (roughly a general-purpose on-demand node), $18 per LoadBalancer Service-month, $0.10 per GiB-month of persistent volume. Based on resource requests, not real usage; DaemonSets and autoscaling are not modelled._

<sub>Generated by RiskLens 0.1.0. Every finding cites the input; re-check with `risklens verify`.</sub>
