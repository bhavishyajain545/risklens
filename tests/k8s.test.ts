import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { reviewKubernetes, verifyEvidence } from '../src/core/index';

const before = readFileSync('examples/k8s/before.yaml', 'utf8');
const after = readFileSync('examples/k8s/after.yaml', 'utf8');
const ids = (b: string, a: string) => reviewKubernetes(b, a).findings.map((f) => `${f.ruleId}:${f.severity}`);

const deploy = (extra = '', container = '', replicas = 3) => `apiVersion: apps/v1
kind: Deployment
metadata: {name: web, namespace: prod}
spec:
  replicas: ${replicas}
  selector: {matchLabels: {app: web}}
  template:
    metadata: {labels: {app: web}}
    spec:
${extra}      containers:
        - name: web
          image: nginx:1.27.0
${container}`;

describe('example manifests', () => {
  const r = reviewKubernetes(before, after);
  it('blocks and finds each planted risk', () => {
    expect(r.verdict).toBe('block');
    const got = r.findings.map((f) => `${f.ruleId}@${f.resource}`);
    for (const want of [
      'K8S-RBAC-WIDENED@ClusterRole/-/shop-api', 'K8S-RBAC-BINDING@ClusterRoleBinding/-/shop-debug', 'K8S-HOSTPATH@Deployment/shop/api', 'K8S-PRIVILEGED@Deployment/shop/api',
      'K8S-DELETE-STATEFUL@PersistentVolumeClaim/shop/uploads', 'K8S-SCALE-DOWN@Deployment/shop/worker', 'K8S-NETPOL-REMOVED@NetworkPolicy/shop/postgres-from-api-only',
      'K8S-SERVICE-EXPOSED@Service/shop/api', 'K8S-IMMUTABLE-FIELD@StatefulSet/shop/postgres', 'K8S-IMAGE-MUTABLE@Deployment/shop/api', 'K8S-PROBE-REMOVED@Deployment/shop/api', 'K8S-COST@Deployment/shop/api',
    ]) expect(got).toContain(want);
  });
  it('does not flag what did not change', () => {
    const touched = new Set(r.findings.map((f) => f.resource));
    for (const quiet of ['Namespace/-/shop', 'ConfigMap/shop/shop-config', 'PodDisruptionBudget/shop/api', 'ServiceAccount/shop/api', 'ClusterRoleBinding/-/shop-api']) expect(touched.has(quiet)).toBe(false);
  });
  it('notices the removed PVC is still mounted', () => {
    expect(r.dependents['PersistentVolumeClaim/shop/uploads']).toEqual(['Deployment/shop/api']);
  });
  it('cites line numbers that point at the quoted text', () => {
    const lines = after.split('\n');
    const priv = r.findings.find((f) => f.ruleId === 'K8S-PRIVILEGED')!.evidence[0];
    expect(lines[priv.line! - 1]).toMatch(/privileged: true/);
    const hp = r.findings.find((f) => f.ruleId === 'K8S-HOSTPATH')!.evidence[0];
    expect(lines[hp.line! - 1]).toMatch(/docker\.sock/);
    const np = r.findings.find((f) => f.ruleId === 'K8S-NETPOL-REMOVED')!.evidence[0];
    expect(np.source).toBe('before');
    expect(before.split('\n')[np.line! - 1]).toMatch(/kind: NetworkPolicy/);
  });
  it('every citation resolves', () => {
    expect(verifyEvidence(r, { before, after })).toEqual([]);
  });
  it('identical inputs produce nothing', () => {
    const same = reviewKubernetes(before, before);
    expect(same.findings).toEqual([]);
    expect(same.verdict).toBe('low-risk');
    expect(same.cost.monthlyDelta).toBe(0);
  });
  it('the reverse direction (rolling the change back) does not raise the forward findings', () => {
    const back = reviewKubernetes(after, before).findings.map((f) => f.ruleId);
    for (const no of ['K8S-PRIVILEGED', 'K8S-HOSTPATH', 'K8S-RBAC-WIDENED', 'K8S-NETPOL-REMOVED', 'K8S-DELETE-STATEFUL', 'K8S-PROBE-REMOVED']) expect(back).not.toContain(no);
  });
});

describe('rules in isolation', () => {
  it('a plain image bump is informational only', () => {
    expect(ids(deploy(), deploy().replace('1.27.0', '1.27.1'))).toEqual(['K8S-IMAGE-CHANGED:info']);
  });
  it('digest-pinned images are not called mutable', () => {
    expect(ids(deploy(), deploy().replace('nginx:1.27.0', 'nginx@sha256:' + 'a'.repeat(64)))).toEqual(['K8S-IMAGE-CHANGED:info']);
    expect(ids(deploy(), deploy().replace('nginx:1.27.0', 'registry.local:5000/nginx'))).toEqual(['K8S-IMAGE-MUTABLE:medium']);
  });
  it('host namespaces, capabilities, privileged in a new workload', () => {
    const got = ids('', deploy('      hostNetwork: true\n      hostPID: true\n', '          securityContext: {capabilities: {add: [NET_ADMIN, CHOWN]}}\n'));
    expect(got.sort()).toEqual(['K8S-CAPABILITIES:high', 'K8S-HOST-NAMESPACE:high', 'K8S-HOST-NAMESPACE:high']);
  });
  it('privilege that already existed is not re-reported', () => {
    const p = deploy('', '          securityContext: {privileged: true}\n');
    expect(ids(p, p.replace('replicas: 3', 'replicas: 4'))).toEqual([]);
  });
  it('scale-down thresholds', () => {
    expect(ids(deploy('', '', 4), deploy('', '', 3))).toEqual([]);
    expect(ids(deploy('', '', 4), deploy('', '', 2))).toEqual(['K8S-SCALE-DOWN:medium']);
    expect(ids(deploy('', '', 4), deploy('', '', 0))).toEqual(['K8S-SCALE-DOWN:high']);
    expect(ids(deploy('', '', 2), deploy('', '', 6))).toEqual([]);
  });
  it('handing replicas to an HPA is not a scale-down; dropping the field without one is', () => {
    const noReplicas = deploy('', '', 4).replace('  replicas: 4\n', '');
    const hpa = '---\napiVersion: autoscaling/v2\nkind: HorizontalPodAutoscaler\nmetadata: {name: web, namespace: prod}\nspec:\n  scaleTargetRef: {apiVersion: apps/v1, kind: Deployment, name: web}\n  minReplicas: 3\n  maxReplicas: 9\n';
    expect(ids(deploy('', '', 4), noReplicas + hpa)).toEqual([]);
    expect(ids(deploy('', '', 4), noReplicas)).toEqual(['K8S-SCALE-DOWN:medium']);
  });
  it('run-as-root: flagged when the guard is dropped, not when the pod-level guard still holds', () => {
    const guarded = deploy('', '          securityContext: {runAsNonRoot: true}\n');
    expect(ids(guarded, deploy())).toEqual(['K8S-RUN-AS-ROOT:medium']);
    expect(ids(guarded, deploy('      securityContext: {runAsNonRoot: true}\n'))).toEqual([]);
    expect(ids(deploy(), deploy('', '          securityContext: {runAsUser: 0}\n'))).toEqual(['K8S-RUN-AS-ROOT:medium']);
  });
  it('selector change is an immutable-field finding', () => {
    expect(ids(deploy(), deploy().replace('matchLabels: {app: web}', 'matchLabels: {app: web, tier: front}'))).toEqual(['K8S-IMMUTABLE-FIELD:medium']);
  });
  it('namespace and CRD removal are critical; namespace lists what lives in it', () => {
    const ns = 'apiVersion: v1\nkind: Namespace\nmetadata: {name: prod}\n---\n';
    const r = reviewKubernetes(ns + deploy(), deploy());
    expect(r.findings[0].ruleId).toBe('K8S-DELETE-NAMESPACE');
    expect(r.dependents['Namespace/-/prod']).toEqual(['Deployment/prod/web']);
    expect(ids('apiVersion: apiextensions.k8s.io/v1\nkind: CustomResourceDefinition\nmetadata: {name: widgets.example.com}\n', '')).toEqual(['K8S-DELETE-CRD:critical']);
  });
  it('removing a Secret a workload still uses is high; an unused one is low', () => {
    const sec = 'apiVersion: v1\nkind: Secret\nmetadata: {name: db, namespace: prod}\ndata: {password: c2VjcmV0}\n---\n';
    const user = deploy('', '          envFrom: [{secretRef: {name: db}}]\n');
    const r = reviewKubernetes(sec + user, user);
    expect(r.findings.map((f) => `${f.ruleId}:${f.severity}`)).toEqual(['K8S-DELETE-REFERENCED:high']);
    expect(JSON.stringify(r)).not.toContain('c2VjcmV0');
    expect(ids(sec + deploy(), deploy())).toEqual(['K8S-DELETE-REFERENCED:low']);
  });
  it('RBAC: secrets read, escalation verbs, namespaced wildcard, anonymous binding', () => {
    const role = (kind: string, rules: string) => `apiVersion: rbac.authorization.k8s.io/v1\nkind: ${kind}\nmetadata: {name: r, namespace: prod}\nrules:\n${rules}`;
    expect(ids('', role('ClusterRole', '  - {apiGroups: [""], resources: [secrets], verbs: [get, list]}\n'))).toEqual(['K8S-RBAC-WIDENED:high']);
    expect(ids('', role('Role', '  - {apiGroups: [""], resources: [secrets], verbs: [get]}\n'))).toEqual(['K8S-RBAC-WIDENED:medium']);
    expect(ids('', role('Role', '  - {apiGroups: ["*"], resources: ["*"], verbs: ["*"]}\n'))).toEqual(['K8S-RBAC-WIDENED:high']);
    expect(ids('', role('ClusterRole', '  - {apiGroups: [rbac.authorization.k8s.io], resources: [clusterroles], verbs: [bind, escalate]}\n'))).toEqual(['K8S-RBAC-WIDENED:critical']);
    expect(ids('', role('ClusterRole', '  - {apiGroups: [""], resources: [pods], verbs: [get, list]}\n'))).toEqual([]);
    const crb = 'apiVersion: rbac.authorization.k8s.io/v1\nkind: ClusterRoleBinding\nmetadata: {name: b}\nroleRef: {kind: ClusterRole, name: view, apiGroup: rbac.authorization.k8s.io}\nsubjects: [{kind: Group, name: "system:unauthenticated"}]\n';
    expect(ids('', crb)).toEqual(['K8S-RBAC-BINDING:critical']);
  });
  it('internal load balancers rank below public ones; source ranges removal is flagged', () => {
    const svc = (extra: string, ann = '') => `apiVersion: v1\nkind: Service\nmetadata: {name: s, namespace: prod${ann}}\nspec:\n  type: LoadBalancer\n  selector: {app: web}\n${extra}`;
    expect(ids('', svc(''))).toContain('K8S-SERVICE-EXPOSED:high');
    expect(ids('', svc('', ', annotations: {networking.gke.io/load-balancer-type: Internal, cloud.google.com/internal: "true"}'))).toContain('K8S-SERVICE-EXPOSED:medium');
    expect(ids(svc('  loadBalancerSourceRanges: [203.0.113.0/24]\n'), svc(''))).toEqual(['K8S-SERVICE-EXPOSED:high']);
  });
  it('shared ConfigMap change lists its consumers', () => {
    const cm = (v: string) => `apiVersion: v1\nkind: ConfigMap\nmetadata: {name: c, namespace: prod}\ndata: {k: ${v}}\n---\n`;
    const user = (n: string) => deploy('', '          envFrom: [{configMapRef: {name: c}}]\n').replace('name: web,', `name: ${n},`) + '---\n';
    const r = reviewKubernetes(cm('a') + user('w1') + user('w2'), cm('b') + user('w1') + user('w2'));
    expect(r.findings.map((f) => f.ruleId)).toEqual(['K8S-SHARED-CONFIG']);
    expect(r.dependents['ConfigMap/prod/c']).toEqual(['Deployment/prod/w1', 'Deployment/prod/w2']);
  });
});

describe('robustness', () => {
  it('handles kind: List, empty documents, comments and CRLF', () => {
    const list = `apiVersion: v1\r\nkind: List\r\nitems:\r\n  - ${deploy().split('\n').join('\r\n    ')}`;
    const r = reviewKubernetes('---\n# nothing\n---\n' + deploy(), list.replace('1.27.0', '1.27.1'));
    expect(r.findings.map((f) => f.ruleId)).toEqual(['K8S-IMAGE-CHANGED']);
    expect(r.findings[0].evidence[1].pointer).toMatch(/^\/items\/0\//);
  });
  it('reports YAML syntax errors with the side and line', () => {
    expect(() => reviewKubernetes('a: [1,\n', deploy())).toThrow(/before: YAML error at line/);
  });
  it('rejects input with no Kubernetes objects', () => {
    expect(() => reviewKubernetes('foo: bar\n', '')).toThrow(/No Kubernetes objects/);
  });
  it('tolerates odd shapes without crashing', () => {
    const odd = 'apiVersion: apps/v1\nkind: Deployment\nmetadata: {name: x}\nspec:\n  template:\n    spec:\n      containers: [null, {name: a}, 5]\n      volumes: [null]\n';
    expect(() => reviewKubernetes(odd, odd.replace('name: a', 'name: b'))).not.toThrow();
    expect(() => reviewKubernetes('kind: Deployment\n', 'kind: Deployment\nspec: 3\n')).not.toThrow();
  });
});
