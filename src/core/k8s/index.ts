import { LineCounter, parseAllDocuments, type Document } from 'yaml';
import type { Action, CostItem, Evidence, ResourceChange, Review, Severity } from '../types';
import { FindingSink, asArray, deepEqual, finalize, fmtUsd, isObj, ptr, resolvePointer, round2 } from '../util';

export interface K8sObject {
  key: string;
  kind: string;
  namespace: string;
  name: string;
  obj: any;
  /** Index of the YAML document, and path inside it (non-empty for `kind: List` items). */
  doc: number;
  base: (string | number)[];
}

interface Parsed {
  objects: K8sObject[];
  docs: Document.Parsed[];
  lc: LineCounter;
}

export const K8S_COST_ASSUMPTIONS =
  'Indicative rates: $24 per requested vCPU-month, $3.20 per requested GiB-month (roughly a general-purpose on-demand node), ' +
  '$18 per LoadBalancer Service-month, $0.10 per GiB-month of persistent volume. Based on resource requests, not real usage; DaemonSets and autoscaling are not modelled.';
const CPU_MONTH = 24, GIB_MONTH = 3.2, LB_MONTH = 18, PV_GIB_MONTH = 0.1;

export function parseManifests(text: string, label: string): Parsed {
  const lc = new LineCounter();
  const docs = parseAllDocuments(text, { lineCounter: lc });
  const objects: K8sObject[] = [];
  docs.forEach((d, doc) => {
    if (d.errors.length) throw new Error(`${label}: YAML error at line ${d.errors[0].linePos?.[0]?.line ?? '?'}: ${d.errors[0].message.split('\n')[0]}`);
    const root = d.toJS();
    const add = (obj: any, base: (string | number)[]) => {
      if (!isObj(obj) || typeof obj.kind !== 'string') return;
      const name = String(obj.metadata?.name ?? obj.metadata?.generateName ?? '');
      const namespace = String(obj.metadata?.namespace ?? '');
      objects.push({ key: `${obj.kind}/${namespace || '-'}/${name}`, kind: obj.kind, namespace, name, obj, doc, base });
    };
    if (isObj(root) && /List$/.test(root.kind ?? '') && Array.isArray(root.items)) root.items.forEach((it: any, i: number) => add(it, ['items', i]));
    else add(root, []);
  });
  return { objects, docs, lc };
}

export function looksLikeKubernetes(text: string): boolean {
  return /^\s*apiVersion:/m.test(text) && /^\s*kind:/m.test(text);
}

const WORKLOADS = new Set(['Deployment', 'StatefulSet', 'DaemonSet', 'ReplicaSet', 'Job', 'CronJob', 'Pod']);
const PSS_RANK: Record<string, number> = { privileged: 0, baseline: 1, restricted: 2 };
const podSpecPath = (kind: string): string[] | null =>
  kind === 'Pod' ? ['spec'] : kind === 'CronJob' ? ['spec', 'jobTemplate', 'spec', 'template', 'spec'] : WORKLOADS.has(kind) ? ['spec', 'template', 'spec'] : null;
const get = (o: any, path: (string | number)[]) => resolvePointer(o, ptr(...path)) as any;

/** Shorten a digest for titles; the full reference stays in the evidence. */
const img = (s: unknown) => String(s).replace(/@sha256:([0-9a-f]{8})[0-9a-f]+/, '@sha256:$1…');

function cpu(q: unknown): number {
  if (q == null) return 0;
  const s = String(q).trim();
  return s.endsWith('m') ? Number(s.slice(0, -1)) / 1000 : Number(s) || 0;
}
function gib(q: unknown): number {
  if (q == null) return 0;
  const m = /^([0-9.]+)\s*([A-Za-z]*)$/.exec(String(q).trim());
  if (!m) return 0;
  const mult: Record<string, number> = { '': 1, K: 1e3, M: 1e6, G: 1e9, T: 1e12, Ki: 1024, Mi: 1024 ** 2, Gi: 1024 ** 3, Ti: 1024 ** 4, m: 1e-3 };
  return (Number(m[1]) * (mult[m[2]] ?? 1)) / 1024 ** 3;
}

export function reviewKubernetes(beforeText: string, afterText: string): Review {
  const before = parseManifests(beforeText, 'before');
  const after = parseManifests(afterText, 'after');
  if (!before.objects.length && !after.objects.length) throw new Error('No Kubernetes objects found in either input (expected YAML documents with apiVersion and kind).');
  const sink = new FindingSink();
  const notes: string[] = [];
  const changes: ResourceChange[] = [];
  const costItems: CostItem[] = [];
  const dependents: Record<string, string[]> = {};
  const bMap = new Map(before.objects.map((o) => [o.key, o]));
  const aMap = new Map(after.objects.map((o) => [o.key, o]));
  for (const side of [before, after]) {
    const seen = new Set<string>();
    for (const o of side.objects) {
      if (seen.has(o.key)) notes.push(`Duplicate object ${o.key} in the ${side === before ? 'before' : 'after'} input; the last one wins.`);
      seen.add(o.key);
    }
  }

  const cite = (side: 'before' | 'after', o: K8sObject, path: (string | number)[], note?: string): Evidence | null => {
    const full = [...o.base, ...path];
    const p = side === 'before' ? before : after;
    const value = resolvePointer(p.docs[o.doc].toJS(), ptr(...full));
    if (value === undefined) return null;
    const node: any = full.length ? p.docs[o.doc].getIn(full, true) : p.docs[o.doc].contents;
    const e: Evidence = { source: side, doc: o.doc, pointer: ptr(...full), value: o.kind === 'Secret' && (path[0] === 'data' || path[0] === 'stringData') ? undefined : value };
    if (node?.range) e.line = p.lc.linePos(node.range[0]).line;
    if (note) e.note = note;
    if (e.value === undefined) { delete e.value; e.note = [note, 'secret value hidden'].filter(Boolean).join('; '); }
    return e;
  };
  const both = (b: K8sObject, a: K8sObject, path: (string | number)[], note?: string) =>
    [cite('before', b, path, note ? `before: ${note}` : 'before'), cite('after', a, path, note ? `after: ${note}` : 'after')].filter((e): e is Evidence => !!e);
  const some = (...e: (Evidence | null)[]) => e.filter((x): x is Evidence => !!x);

  // Which workloads consume a ConfigMap / Secret / PVC / ServiceAccount (for blast radius).
  const consumers = (objs: K8sObject[], kind: string, ns: string, name: string): K8sObject[] =>
    objs.filter((w) => {
      const sp = podSpecPath(w.kind);
      if (!sp || w.namespace !== ns) return false;
      const spec = get(w.obj, sp);
      if (!isObj(spec)) return false;
      const cs = [...asArray<any>(spec.containers), ...asArray<any>(spec.initContainers)];
      if (kind === 'ConfigMap')
        return asArray<any>(spec.volumes).some((v) => v?.configMap?.name === name || asArray<any>(v?.projected?.sources).some((s) => s?.configMap?.name === name)) ||
          cs.some((c) => asArray<any>(c.envFrom).some((e) => e?.configMapRef?.name === name) || asArray<any>(c.env).some((e) => e?.valueFrom?.configMapKeyRef?.name === name));
      if (kind === 'Secret')
        return asArray<any>(spec.volumes).some((v) => v?.secret?.secretName === name || asArray<any>(v?.projected?.sources).some((s) => s?.secret?.name === name)) ||
          asArray<any>(spec.imagePullSecrets).some((s) => s?.name === name) ||
          cs.some((c) => asArray<any>(c.envFrom).some((e) => e?.secretRef?.name === name) || asArray<any>(c.env).some((e) => e?.valueFrom?.secretKeyRef?.name === name));
      if (kind === 'PersistentVolumeClaim') return asArray<any>(spec.volumes).some((v) => v?.persistentVolumeClaim?.claimName === name);
      if (kind === 'ServiceAccount') return (spec.serviceAccountName ?? spec.serviceAccount) === name;
      return false;
    });

  const workloadCost = (o: K8sObject | undefined): { monthly: number; desc: string } => {
    if (!o) return { monthly: 0, desc: 'absent' };
    if (o.kind === 'Service') return o.obj.spec?.type === 'LoadBalancer' ? { monthly: LB_MONTH, desc: 'LoadBalancer Service' } : { monthly: 0, desc: `${o.obj.spec?.type ?? 'ClusterIP'} Service` };
    if (o.kind === 'PersistentVolumeClaim') {
      const g = gib(o.obj.spec?.resources?.requests?.storage);
      return { monthly: g * PV_GIB_MONTH, desc: `${round2(g)} GiB volume` };
    }
    const sp = podSpecPath(o.kind);
    if (!sp || o.kind === 'DaemonSet' || o.kind === 'Job' || o.kind === 'CronJob') return { monthly: 0, desc: '' };
    const spec = get(o.obj, sp) ?? {};
    const replicas = o.kind === 'Pod' ? 1 : Number(o.obj.spec?.replicas ?? 1);
    let c = 0, m = 0;
    for (const ct of asArray<any>(spec.containers)) { c += cpu(ct?.resources?.requests?.cpu); m += gib(ct?.resources?.requests?.memory); }
    let vol = 0;
    if (o.kind === 'StatefulSet') for (const t of asArray<any>(o.obj.spec?.volumeClaimTemplates)) vol += gib(t?.spec?.resources?.requests?.storage);
    return { monthly: replicas * (c * CPU_MONTH + m * GIB_MONTH + vol * PV_GIB_MONTH), desc: `${replicas} x (${round2(c)} vCPU, ${round2(m)} GiB${vol ? `, ${round2(vol)} GiB disk` : ''})` };
  };

  const allKeys = [...new Set([...bMap.keys(), ...aMap.keys()])];
  for (const key of allKeys) {
    const b = bMap.get(key), a = aMap.get(key);
    const action: Action = !b ? 'create' : !a ? 'delete' : deepEqual(b.obj, a.obj) ? 'no-op' : 'update';
    const o = (a ?? b)!;
    changes.push({ address: key, type: o.kind, action });
    if (action === 'no-op') continue;

    // ---- cost ----
    const cb = workloadCost(b), ca = workloadCost(a);
    if (round2(cb.monthly) !== round2(ca.monthly)) {
      const paths: (string | number)[][] = o.kind === 'Service' ? [['spec', 'type']] : o.kind === 'PersistentVolumeClaim' ? [['spec', 'resources', 'requests', 'storage']] : [['spec', 'replicas'], [...(podSpecPath(o.kind) ?? []), 'containers', 0, 'resources', 'requests']];
      const evidence = some(...paths.flatMap((p) => [b ? cite('before', b, p, 'before') : null, a ? cite('after', a, p, 'after') : null]));
      if (!evidence.length) evidence.push(...some(cite(a ? 'after' : 'before', o, ['kind'])));
      costItems.push({ resource: key, description: b && a ? `${cb.desc} → ${ca.desc}` : a ? `new ${ca.desc}` : `removed ${cb.desc}`, beforeMonthly: round2(cb.monthly), afterMonthly: round2(ca.monthly), evidence });
    }

    // ---- deletions ----
    if (action === 'delete' && b) {
      const kindEv = some(cite('before', b, ['kind'], 'present before, absent after'), cite('before', b, ['metadata', 'name']));
      if (b.kind === 'Namespace') {
        const inside = before.objects.filter((x) => x.namespace === b.name);
        dependents[key] = inside.map((x) => x.key);
        sink.add({
          ruleId: 'K8S-DELETE-NAMESPACE', category: 'irreversible', severity: 'critical', resource: key, title: `Namespace ${b.name} is removed`,
          detail: `Deleting a namespace deletes everything in it, including PersistentVolumeClaims and Secrets. ${inside.length} object(s) in the before manifests live there` + (inside.length ? `: ${inside.slice(0, 8).map((x) => x.key).join(', ')}${inside.length > 8 ? ', …' : ''}.` : '.'),
          evidence: [...kindEv, ...some(...inside.slice(0, 6).map((x) => cite('before', x, ['metadata', 'namespace'], x.key)))],
          remediation: 'Remove workloads first and confirm no data remains, or keep the namespace.',
        });
      } else if (b.kind === 'CustomResourceDefinition') {
        sink.add({
          ruleId: 'K8S-DELETE-CRD', category: 'irreversible', severity: 'critical', resource: key, title: `CRD ${b.name} is removed`,
          detail: 'Deleting a CustomResourceDefinition deletes every custom resource of that type in every namespace; operators that own them then tear down what they manage.',
          evidence: kindEv, remediation: 'Back up the custom resources and confirm the owning operator is being retired on purpose.',
        });
      } else if (b.kind === 'PersistentVolumeClaim' || b.kind === 'PersistentVolume' || b.kind === 'StatefulSet') {
        const users = b.kind === 'PersistentVolumeClaim' ? consumers(after.objects, b.kind, b.namespace, b.name) : [];
        if (users.length) dependents[key] = users.map((u) => u.key);
        sink.add({
          ruleId: 'K8S-DELETE-STATEFUL', category: 'irreversible', severity: b.kind === 'StatefulSet' ? 'high' : 'critical', resource: key, title: `${b.kind} ${b.name} is removed`,
          detail:
            (b.kind === 'StatefulSet'
              ? 'Removing a StatefulSet stops its pods; its volume claims are kept unless a retention policy or a later cleanup deletes them.'
              : 'With the default Delete reclaim policy the underlying volume and its data are destroyed with the claim.') +
            (users.length ? ` Still referenced after the change by: ${users.map((u) => u.key).join(', ')}.` : ''),
          evidence: [...kindEv, ...some(cite('before', b, ['spec', 'resources', 'requests', 'storage']), ...users.map((u) => cite('after', u, [...podSpecPath(u.kind)!, 'volumes'], `${u.key} still mounts it`)))],
          remediation: 'Snapshot or back up the volume and check the StorageClass reclaim policy before removing it.',
        });
      } else if (b.kind === 'NetworkPolicy') {
        sink.add({
          ruleId: 'K8S-NETPOL-REMOVED', category: 'exposure', severity: 'high', resource: key, title: `NetworkPolicy ${b.name} is removed`,
          detail: 'Pods it selected fall back to whatever other policies allow; with no remaining policy, all traffic to them is allowed.',
          evidence: [...kindEv, ...some(cite('before', b, ['spec', 'podSelector'], 'pods that lose the policy'))],
        });
      } else if (b.kind === 'PodDisruptionBudget') {
        sink.add({
          ruleId: 'K8S-PDB-REMOVED', category: 'availability', severity: 'medium', resource: key, title: `PodDisruptionBudget ${b.name} is removed`,
          detail: 'Node drains and upgrades may now evict all matching pods at once.', evidence: kindEv,
        });
      } else if (b.kind === 'ConfigMap' || b.kind === 'Secret' || b.kind === 'ServiceAccount') {
        const users = consumers(after.objects, b.kind, b.namespace, b.name);
        if (users.length) dependents[key] = users.map((u) => u.key);
        sink.add({
          ruleId: 'K8S-DELETE-REFERENCED', category: users.length ? 'blast-radius' : 'availability', severity: users.length ? 'high' : 'low', resource: key, title: `${b.kind} ${b.name} is removed${users.length ? ` but ${users.length} workload(s) still reference it` : ''}`,
          detail: users.length ? `New pods of ${users.map((u) => u.key).join(', ')} will fail to start (missing ${b.kind}).` : `No workload in the after manifests references this ${b.kind}.`,
          evidence: [...kindEv, ...some(...users.map((u) => cite('after', u, podSpecPath(u.kind)!, `${u.key} still references ${b.name}`)))],
        });
      } else {
        sink.add({
          ruleId: 'K8S-DELETE', category: 'availability', severity: WORKLOADS.has(b.kind) || b.kind === 'Service' || b.kind === 'Ingress' ? 'medium' : 'low', resource: key, title: `${b.kind} ${b.name} is removed`,
          detail: `${key} exists in the before manifests and not in the after manifests. With pruning enabled (kubectl apply --prune, Argo CD, Flux) it is deleted from the cluster.`,
          evidence: kindEv,
        });
      }
      continue;
    }
    if (!a) continue;

    // ---- RBAC ----
    if (a.kind === 'ClusterRole' || a.kind === 'Role') {
      const oldRules = asArray<any>(b?.obj.rules);
      asArray<any>(a.obj.rules).forEach((r, ri) => {
        if (oldRules.some((o2) => deepEqual(o2, r))) return;
        const verbs = asArray<string>(r.verbs), res = asArray<string>(r.resources), groups = asArray<string>(r.apiGroups);
        const anyVerb = verbs.includes('*'), anyRes = res.includes('*'), write = verbs.some((v) => ['create', 'update', 'patch', 'delete', 'deletecollection', '*'].includes(v));
        let severity: Severity | null = null, why = '';
        if (anyVerb && anyRes) { severity = a.kind === 'ClusterRole' ? 'critical' : 'high'; why = `every verb on every resource${groups.includes('*') ? ' in every API group' : ''}`; }
        else if (verbs.some((v) => ['escalate', 'bind', 'impersonate'].includes(v))) { severity = 'critical'; why = `privilege-escalation verb(s) ${verbs.filter((v) => ['escalate', 'bind', 'impersonate'].includes(v)).join(', ')}`; }
        else if (res.includes('secrets') || anyRes) { severity = a.kind === 'ClusterRole' ? 'high' : 'medium'; why = `${verbs.join('/')} on ${anyRes ? 'every resource' : 'secrets'}`; }
        else if (anyVerb || (write && res.some((x) => /^(pods\/exec|pods\/attach|nodes|clusterroles|clusterrolebindings|roles|rolebindings|serviceaccounts\/token|validatingwebhookconfigurations|mutatingwebhookconfigurations)$/.test(x)))) { severity = 'high'; why = `${verbs.join('/')} on ${res.join(', ')}`; }
        else if (b) { severity = 'low'; why = `${verbs.join('/')} on ${res.join(', ') || asArray(r.nonResourceURLs).join(', ')}`; }
        if (!severity) return;
        sink.add({
          ruleId: 'K8S-RBAC-WIDENED', category: 'iam', severity, resource: key, title: `${a.kind} ${b ? 'gains' : 'created with'} ${why}`,
          detail: `rules[${ri}] is new${b ? ' compared with the before manifests' : ''}: verbs [${verbs.join(', ')}] on resources [${res.join(', ')}] in apiGroups [${groups.map((g) => g || 'core').join(', ')}]. ${a.kind === 'ClusterRole' ? 'It applies cluster-wide wherever the role is bound.' : `It applies in namespace ${a.namespace || 'default'}.`}`,
          evidence: some(cite('after', a, ['rules', ri])), remediation: 'List the exact verbs and resources the workload needs.',
        });
      });
    }
    if (a.kind === 'ClusterRoleBinding' || a.kind === 'RoleBinding') {
      const subj = (o2: K8sObject | undefined) => asArray<any>(o2?.obj.subjects).map((s) => `${s.kind}:${s.namespace ? s.namespace + '/' : ''}${s.name}`);
      const oldSubj = new Set(b && b.obj.roleRef?.name === a.obj.roleRef?.name ? subj(b) : []);
      const fresh = subj(a).filter((s) => !oldSubj.has(s));
      const role = String(a.obj.roleRef?.name ?? '');
      const anon = fresh.filter((s) => /system:(anonymous|unauthenticated|authenticated)$/.test(s));
      if (fresh.length && (anon.length || /^(cluster-admin|admin|edit|system:masters)$/.test(role))) {
        const severity: Severity = anon.length || (role === 'cluster-admin' && a.kind === 'ClusterRoleBinding') ? 'critical' : 'high';
        sink.add({
          ruleId: 'K8S-RBAC-BINDING', category: 'iam', severity, resource: key, title: `${role} bound to ${fresh.slice(0, 3).join(', ')}${a.kind === 'ClusterRoleBinding' ? ' cluster-wide' : ''}`,
          detail: `${a.kind} ${a.name} grants role ${role} to new subject(s): ${fresh.join(', ')}.` + (anon.length ? ` ${anon.join(', ')} covers every caller, including unauthenticated ones.` : ''),
          evidence: some(cite('after', a, ['roleRef']), cite('after', a, ['subjects'])), remediation: 'Bind a narrowly scoped Role in the namespaces that need it.',
        });
      }
    }

    // ---- Pod Security Admission ----
    if (b && a.kind === 'Namespace') {
      const label = 'pod-security.kubernetes.io/enforce';
      const level = (v: unknown) => {
        const s = String(v ?? '').split(':')[0];
        return s in PSS_RANK ? s : undefined;
      };
      const bl = level(b.obj.metadata?.labels?.[label]), al = level(a.obj.metadata?.labels?.[label]);
      if (bl !== undefined && (al === undefined || PSS_RANK[al] < PSS_RANK[bl]))
        sink.add({
          ruleId: 'K8S-POD-SECURITY-LOOSENED', category: 'exposure', severity: al === 'baseline' ? 'medium' : 'high', resource: key,
          title: `Namespace ${a.name} Pod Security enforcement ${bl} → ${al ?? 'removed'}`,
          detail:
            al === undefined
              ? `The ${label} label is gone, so Pod Security Admission no longer restricts which pods are admitted to this namespace.`
              : al === 'baseline'
                ? 'Baseline blocks only the most dangerous pod settings; the restricted-mode controls (non-root, dropped capabilities, seccomp) are no longer enforced.'
                : 'Privileged mode disables Pod Security Admission checks in this namespace: pods can run privileged, with hostPath volumes and host namespaces.',
          evidence: some(cite('before', b, ['metadata', 'labels', label], 'before'), cite('after', a, ['metadata', 'labels', label], 'after') ?? cite('after', a, ['metadata', 'labels'], 'after: label removed')),
          remediation: 'Keep enforce at restricted (or at least baseline) and use the warn/audit labels for a gradual rollout.',
        });
    }

    // ---- ServiceAccount token automounting ----
    if (b && a.kind === 'ServiceAccount') {
      const btok = b.obj.automountServiceAccountToken, atok = a.obj.automountServiceAccountToken;
      if (btok === false && atok !== false)
        sink.add({
          ruleId: 'K8S-AUTOMOUNT-TOKEN', category: 'exposure', severity: 'medium', resource: key, title: `ServiceAccount ${a.name} automounts tokens again`,
          detail: `automountServiceAccountToken was false${atok === true ? ' and is now true' : ' and is no longer set (the default is true)'}. Every pod that uses this ServiceAccount and does not opt out itself gets the account token mounted, so any process in it can call the API with its permissions.`,
          evidence: some(cite('before', b, ['automountServiceAccountToken'], 'before'), atok === true ? cite('after', a, ['automountServiceAccountToken'], 'after') : null),
          remediation: 'Keep automountServiceAccountToken: false and mount a projected, short-lived token only in the workloads that need API access.',
        });
    }

    // ---- Services / Ingress ----
    if (a.kind === 'Service') {
      const bt = b?.obj.spec?.type ?? 'ClusterIP', at = a.obj.spec?.type ?? 'ClusterIP';
      if ((at === 'LoadBalancer' || at === 'NodePort') && (!b || bt !== at)) {
        const internal = Object.entries<any>(a.obj.metadata?.annotations ?? {}).some(([k, v]) => /internal/i.test(k) && String(v) !== 'false');
        sink.add({
          ruleId: 'K8S-SERVICE-EXPOSED', category: 'exposure', severity: at === 'LoadBalancer' && !internal ? 'high' : 'medium', resource: key, title: `Service ${b ? `type changes ${bt} → ${at}` : `created as ${at}`}`,
          detail: at === 'LoadBalancer' ? `The cloud provider provisions a load balancer${internal ? ' (annotated as internal)' : ' with a public address unless an internal annotation is set'}, and it adds a monthly charge.` : 'NodePort opens the port on every node; reachability depends on node firewalls.',
          evidence: b ? both(b, a, ['spec', 'type']) : some(cite('after', a, ['spec', 'type'])),
          remediation: 'Use an Ingress or an internal load balancer, or set loadBalancerSourceRanges.',
        });
      }
      if (b && !deepEqual(b.obj.spec?.selector, a.obj.spec?.selector)) {
        sink.add({
          ruleId: 'K8S-SERVICE-SELECTOR', category: 'availability', severity: 'medium', resource: key, title: 'Service selector changed',
          detail: 'Traffic moves to whichever pods match the new selector. If none match, the Service has no endpoints.', evidence: both(b, a, ['spec', 'selector']),
        });
      }
      if (b && asArray(b.obj.spec?.loadBalancerSourceRanges).length && !asArray(a.obj.spec?.loadBalancerSourceRanges).length && at === 'LoadBalancer')
        sink.add({
          ruleId: 'K8S-SERVICE-EXPOSED', category: 'exposure', severity: 'high', resource: key, title: 'loadBalancerSourceRanges removed',
          detail: 'The load balancer was restricted to specific source ranges; without the field it accepts traffic from anywhere.', evidence: some(cite('before', b, ['spec', 'loadBalancerSourceRanges'], 'present before, absent after')),
        });
    }
    if (a.kind === 'Ingress') {
      const hosts = (o2: K8sObject | undefined) => asArray<any>(o2?.obj.spec?.rules).map((r) => String(r.host ?? '*'));
      const old = new Set(hosts(b));
      const idx = hosts(a).map((h, i) => ({ h, i })).filter(({ h }) => !old.has(h));
      if (idx.length)
        sink.add({
          ruleId: 'K8S-INGRESS-HOST', category: 'exposure', severity: 'low', resource: key, title: `Ingress exposes new host(s): ${idx.map((x) => x.h).join(', ')}`,
          detail: 'New hostnames are routed to in-cluster services.', evidence: some(...idx.map(({ i }) => cite('after', a, ['spec', 'rules', i, 'host']) ?? cite('after', a, ['spec', 'rules', i]))),
        });
    }

    if (a.kind === 'Ingress' && b) {
      const tlsHosts = (o2: K8sObject) => asArray<any>(o2.obj.spec?.tls).flatMap((t) => asArray<string>(t?.hosts).map(String));
      const oldHosts = new Set(tlsHosts(b)), newHosts = new Set(tlsHosts(a));
      const stillRouted = (h: string) => asArray<any>(a.obj.spec?.rules).findIndex((r) => String(r?.host ?? '*') === h);
      const tlsRemoved = asArray<any>(b.obj.spec?.tls).length > 0 && !asArray<any>(a.obj.spec?.tls).length;
      const dropped = tlsRemoved ? [] : [...oldHosts].filter((h) => !newHosts.has(h) && stillRouted(h) >= 0);
      if (tlsRemoved || dropped.length) {
        sink.add({
          ruleId: 'K8S-INGRESS-TLS-REMOVED', category: 'exposure', severity: 'high', resource: key,
          title: tlsRemoved ? `Ingress ${a.name} drops its TLS configuration` : `Ingress ${a.name} drops TLS for host(s): ${dropped.join(', ')}`,
          detail: tlsRemoved
            ? 'spec.tls is gone, so every host this Ingress routes is served without its configured certificate (plain HTTP, or the controller default certificate).'
            : `${dropped.join(', ')} no longer appear in spec.tls and fall back to plain HTTP or the controller default certificate.`,
          evidence: some(
            ...(tlsRemoved
              ? [cite('before', b, ['spec', 'tls'], 'present before, absent after')]
              : asArray<any>(b.obj.spec?.tls).flatMap((t, ti) =>
                  asArray<string>(t?.hosts).some((h) => dropped.includes(String(h))) ? [cite('before', b, ['spec', 'tls', ti], 'before: host was served over TLS')] : [])),
            ...dropped.map((h) => cite('after', a, ['spec', 'rules', stillRouted(h), 'host'], 'after: host still routed, no longer in tls')),
          ),
          remediation: 'Keep the host in spec.tls with its secretName, or terminate TLS upstream of the Ingress.',
        });
      }
    }

    // ---- ConfigMap / Secret content change: who picks it up ----
    if (b && (a.kind === 'ConfigMap' || a.kind === 'Secret')) {
      const users = consumers(after.objects, a.kind, a.namespace, a.name);
      if (users.length >= 2) {
        dependents[key] = users.map((u) => u.key);
        sink.add({
          ruleId: 'K8S-SHARED-CONFIG', category: 'blast-radius', severity: users.length >= 4 ? 'medium' : 'low', resource: key, title: `${a.kind} ${a.name} changes and is consumed by ${users.length} workloads`,
          detail: `A change to this ${a.kind} reaches ${users.map((u) => u.key).join(', ')} (mounted volumes update live; environment variables on the next restart).`,
          evidence: some(cite('after', a, ['metadata', 'name']), ...users.slice(0, 6).map((u) => cite('after', u, [...podSpecPath(u.kind)!, 'containers'], `${u.key} consumes it`))),
        });
      }
    }

    // ---- workloads ----
    const sp = podSpecPath(a.kind);
    if (sp) {
      const aSpec = get(a.obj, sp) ?? {}, bSpec = b ? get(b.obj, sp) ?? {} : {};
      if (b) {
        // Immutable fields: the API server rejects the update, so tooling deletes and recreates.
        const immutable: (string | number)[][] = [];
        if (['Deployment', 'StatefulSet', 'DaemonSet', 'ReplicaSet'].includes(a.kind) && !deepEqual(b.obj.spec?.selector, a.obj.spec?.selector)) immutable.push(['spec', 'selector']);
        if (a.kind === 'StatefulSet') for (const f of ['serviceName', 'volumeClaimTemplates', 'podManagementPolicy']) if (!deepEqual(b.obj.spec?.[f], a.obj.spec?.[f])) immutable.push(['spec', f]);
        if (a.kind === 'Job' && !deepEqual(b.obj.spec?.template, a.obj.spec?.template)) immutable.push(['spec', 'template']);
        if (immutable.length)
          sink.add({
            ruleId: 'K8S-IMMUTABLE-FIELD', category: 'availability', severity: a.kind === 'StatefulSet' ? 'high' : 'medium', resource: key, title: `Immutable field changed: ${immutable.map((p) => p.join('.')).join(', ')}`,
            detail: `The API server rejects updates to ${immutable.map((p) => p.join('.')).join(', ')} on a ${a.kind}. The apply fails, or tooling configured to force/replace deletes and recreates the ${a.kind} (all pods restart${a.kind === 'StatefulSet' ? '; volumes are re-bound only if claim names still match' : ''}).`,
            evidence: immutable.flatMap((p) => both(b, a, p)), remediation: 'Create a new object under a new name and migrate, rather than editing the immutable field in place.',
          });
        // Replicas
        if (a.kind !== 'DaemonSet' && a.kind !== 'Pod' && a.kind !== 'Job' && a.kind !== 'CronJob') {
          const br = Number(b.obj.spec?.replicas ?? 1), ar = Number(a.obj.spec?.replicas ?? 1);
          const autoscaled = after.objects.some((h) => h.kind === 'HorizontalPodAutoscaler' && h.namespace === a.namespace && h.obj.spec?.scaleTargetRef?.name === a.name && (h.obj.spec?.scaleTargetRef?.kind ?? a.kind) === a.kind);
          if (a.obj.spec?.replicas === undefined && autoscaled) {
            // replicas handed over to an autoscaler: not a scale-down
          } else if (ar < br && (ar === 0 || ar <= br / 2 || ar === 1))
            sink.add({
              ruleId: 'K8S-SCALE-DOWN', category: 'availability', severity: ar === 0 ? 'high' : 'medium', resource: key, title: `Replicas ${br} → ${ar}`,
              detail: ar === 0 ? 'Scaling to zero stops the workload entirely.' : ar === 1 ? 'A single replica means any pod restart or node drain is an outage.' : 'Capacity is cut by half or more.',
              evidence: some(cite('before', b, ['spec', 'replicas'], 'before'), cite('after', a, ['spec', 'replicas'], 'after') ?? cite('after', a, ['spec'], 'after: replicas absent, defaults to 1')),
            });
        }
        if (a.kind === 'Deployment' && a.obj.spec?.strategy?.type === 'Recreate' && b.obj.spec?.strategy?.type !== 'Recreate')
          sink.add({
            ruleId: 'K8S-STRATEGY-RECREATE', category: 'availability', severity: 'medium', resource: key, title: 'Rollout strategy changed to Recreate',
            detail: 'Every rollout now stops all old pods before starting new ones, so each deploy is a short outage.', evidence: some(cite('after', a, ['spec', 'strategy', 'type'])),
          });
      }
      // Pod-level privilege
      for (const f of ['hostNetwork', 'hostPID', 'hostIPC'])
        if (aSpec[f] === true && bSpec[f] !== true)
          sink.add({
            ruleId: 'K8S-HOST-NAMESPACE', category: 'exposure', severity: 'high', resource: key, title: `${f} enabled`,
            detail: `Pods share the node's ${f === 'hostNetwork' ? 'network stack (they can bind node ports and reach node-local services)' : f === 'hostPID' ? 'process namespace (they can see and signal host processes)' : 'IPC namespace'}.`,
            evidence: some(cite('after', a, [...sp, f])),
          });
      if (bSpec.automountServiceAccountToken === false && aSpec.automountServiceAccountToken !== false)
        sink.add({
          ruleId: 'K8S-AUTOMOUNT-TOKEN', category: 'exposure', severity: 'medium', resource: key, title: `${a.kind} ${a.name} automounts the service account token again`,
          detail: `automountServiceAccountToken was false${aSpec.automountServiceAccountToken === true ? ' and is now true' : ' and is no longer set (the default is true)'}. Every pod of this workload gets the service account token mounted, so any process in it can call the API with the account's permissions.`,
          evidence: some(
            cite('before', b!, [...sp, 'automountServiceAccountToken'], aSpec.automountServiceAccountToken === true ? 'before' : 'before: false, absent after (defaults to true)'),
            aSpec.automountServiceAccountToken === true ? cite('after', a, [...sp, 'automountServiceAccountToken'], 'after') : null,
          ),
          remediation: 'Keep automountServiceAccountToken: false and mount a projected, short-lived token only where the workload needs API access.',
        });
      const oldHostPaths = new Set(asArray<any>(bSpec.volumes).map((v) => v?.hostPath?.path).filter(Boolean));
      asArray<any>(aSpec.volumes).forEach((v, vi) => {
        const hp = v?.hostPath?.path;
        if (!hp || oldHostPaths.has(hp)) return;
        const bad = /^\/($|etc|root|var\/run\/docker\.sock|run\/containerd|var\/lib\/kubelet|proc|sys|dev)/.test(hp);
        sink.add({
          ruleId: 'K8S-HOSTPATH', category: 'exposure', severity: bad ? 'critical' : 'high', resource: key, title: `Mounts host path ${hp}`,
          detail: bad ? `${hp} gives the pod control of the node (container runtime socket, host filesystem or kernel interfaces).` : 'hostPath volumes let a pod read or change files on the node.',
          evidence: some(cite('after', a, [...sp, 'volumes', vi, 'hostPath', 'path'])),
        });
      });
      // Containers
      const bCts = new Map<string, any>([...asArray<any>(bSpec.containers), ...asArray<any>(bSpec.initContainers)].map((c) => [c?.name, c]));
      for (const listKey of ['containers', 'initContainers'])
        asArray<any>(aSpec[listKey]).forEach((ct, ci) => {
          const old = bCts.get(ct?.name);
          const cp = [...sp, listKey, ci];
          const sc = ct?.securityContext ?? {}, osc = old?.securityContext ?? {};
          if (sc.privileged === true && osc.privileged !== true)
            sink.add({
              ruleId: 'K8S-PRIVILEGED', category: 'exposure', severity: 'critical', resource: key, title: `Container ${ct.name} runs privileged`,
              detail: 'A privileged container has root on the node: all capabilities, all devices, no seccomp or AppArmor confinement.',
              evidence: some(cite('after', a, [...cp, 'securityContext', 'privileged'])), remediation: 'Grant the specific capability needed instead of privileged: true.',
            });
          const caps = asArray<string>(sc.capabilities?.add).filter((x) => !asArray<string>(osc.capabilities?.add).includes(x));
          const dangerous = caps.filter((x) => /^(ALL|SYS_ADMIN|NET_ADMIN|SYS_PTRACE|SYS_MODULE|DAC_READ_SEARCH|NET_RAW|BPF)$/.test(x));
          if (dangerous.length)
            sink.add({
              ruleId: 'K8S-CAPABILITIES', category: 'exposure', severity: dangerous.some((x) => x === 'ALL' || x === 'SYS_ADMIN' || x === 'SYS_MODULE') ? 'critical' : 'high', resource: key, title: `Container ${ct.name} adds capabilities ${dangerous.join(', ')}`,
              detail: 'These Linux capabilities allow escaping or tampering with the node or its network.', evidence: some(cite('after', a, [...cp, 'securityContext', 'capabilities', 'add'])),
            });
          if (old && aSpec.securityContext?.runAsNonRoot !== true && osc.runAsUser !== 0 && (sc.runAsUser === 0 || (osc.runAsNonRoot === true && sc.runAsNonRoot !== true)))
            sink.add({
              ruleId: 'K8S-RUN-AS-ROOT', category: 'exposure', severity: 'medium', resource: key, title: `Container ${ct.name} may now run as root`,
              detail: sc.runAsUser === 0 ? 'runAsUser is set to 0.' : 'runAsNonRoot was true and is no longer set.',
              evidence: some(cite('after', a, [...cp, 'securityContext', 'runAsUser']), b ? cite('before', b, [...sp, listKey, asArray<any>(bSpec[listKey]).findIndex((x) => x?.name === ct.name), 'securityContext'], 'before') : null, cite('after', a, cp.concat('name'))),
            });
          if (old) {
            for (const probe of ['readinessProbe', 'livenessProbe'])
              if (old[probe] && !ct[probe])
                sink.add({
                  ruleId: 'K8S-PROBE-REMOVED', category: 'availability', severity: 'medium', resource: key, title: `${probe} removed from container ${ct.name}`,
                  detail: probe === 'readinessProbe' ? 'Pods receive traffic as soon as they start, ready or not; bad rollouts are no longer held back.' : 'Hung containers are no longer restarted automatically.',
                  evidence: some(b ? cite('before', b, [...sp, listKey, asArray<any>(bSpec[listKey]).findIndex((x) => x?.name === ct.name), probe], 'present before, absent after') : null, cite('after', a, cp.concat('name'))),
                });
            if (old.resources?.limits && !ct.resources?.limits)
              sink.add({
                ruleId: 'K8S-LIMITS-REMOVED', category: 'availability', severity: 'medium', resource: key, title: `Resource limits removed from container ${ct.name}`,
                detail: 'Without limits one container can exhaust a node and take neighbouring pods down with it.',
                evidence: some(b ? cite('before', b, [...sp, listKey, asArray<any>(bSpec[listKey]).findIndex((x) => x?.name === ct.name), 'resources', 'limits'], 'present before, absent after') : null, cite('after', a, cp.concat('name'))),
              });
          }
          if (typeof ct?.image === 'string' && ct.image !== old?.image) {
            const noDigest = !ct.image.includes('@sha256:');
            const tag = ct.image.split('@')[0].split('/').pop()!.split(':')[1];
            if (noDigest && (!tag || tag === 'latest'))
              sink.add({
                ruleId: 'K8S-IMAGE-MUTABLE', category: 'availability', severity: 'medium', resource: key, title: `Container ${ct.name} uses a mutable image tag (${ct.image})`,
                detail: 'An untagged or :latest image means the running code can change on any pod restart, and a rollback is not reproducible.',
                evidence: some(cite('after', a, [...cp, 'image']), old && b ? cite('before', b, [...sp, listKey, asArray<any>(bSpec[listKey]).findIndex((x) => x?.name === ct.name), 'image'], 'before') : null),
                remediation: 'Pin a version tag or, better, a digest.',
              });
            else if (old && b)
              sink.add({
                ruleId: 'K8S-IMAGE-CHANGED', category: 'availability', severity: 'info', resource: key, title: `Container ${ct.name} image ${img(old.image)} → ${img(ct.image)}`,
                detail: 'A normal rollout; listed so the reviewer can see exactly which images change.',
                evidence: some(cite('before', b, [...sp, listKey, asArray<any>(bSpec[listKey]).findIndex((x) => x?.name === ct.name), 'image'], 'before'), cite('after', a, [...cp, 'image'], 'after')),
              });
          }
        });
    }
  }

  const delta = round2(costItems.reduce((s, c) => s + c.afterMonthly - c.beforeMonthly, 0));
  if (costItems.length && Math.abs(delta) >= 25) {
    const top = [...costItems].sort((x, y) => Math.abs(y.afterMonthly - y.beforeMonthly) - Math.abs(x.afterMonthly - x.beforeMonthly));
    sink.add({
      ruleId: 'K8S-COST', category: 'cost', resource: top[0].resource, severity: delta >= 2000 ? 'high' : delta >= 300 ? 'medium' : delta > 0 ? 'low' : 'info',
      title: `Estimated run-rate change ${fmtUsd(delta)}/month (from resource requests)`,
      detail: top.slice(0, 6).map((c) => `${c.resource}: ${c.description} (${fmtUsd(round2(c.afterMonthly - c.beforeMonthly))}/mo)`).join('; ') + '. Estimate only: ' + K8S_COST_ASSUMPTIONS,
      evidence: top.slice(0, 6).flatMap((c) => c.evidence),
    });
  }
  return finalize('kubernetes', changes, sink, costItems, K8S_COST_ASSUMPTIONS, dependents, notes);
}
