import type { Action, CostItem, Evidence, ResourceChange, Review, Severity } from '../types';
import { FindingSink, asArray, finalize, fmtUsd, isObj, ptr, resolvePointer, round2 } from '../util';
import { buildEdges, configAddress, dependentsOf } from './graph';
import { classify, looksLikePolicy, policyWidening } from './iam';
import { BUILTIN_PRICE_TABLES, COST_ASSUMPTIONS, PRICED_TYPES, price, type PriceTables } from './cost';

/** Resource types whose destruction loses data or identity that a re-apply cannot bring back. */
const STATEFUL: RegExp[] = [
  /^aws_(db_instance|rds_cluster|rds_global_cluster|dynamodb_table|s3_bucket|ebs_volume|efs_file_system|kms_key|redshift_cluster|opensearch_domain|elasticsearch_domain|docdb_cluster|neptune_cluster|elasticache_(cluster|replication_group)|route53_zone|ecr_repository|secretsmanager_secret|cloudwatch_log_group|backup_vault|eks_cluster|kinesis_stream|sqs_queue|msk_cluster|cognito_user_pool|fsx_\w+|glacier_vault|ssm_parameter|db_snapshot|db_cluster_snapshot|memorydb_cluster|qldb_ledger|timestreamwrite_(database|table))$/,
  /^google_(sql_database_instance|sql_database|storage_bucket|bigquery_(dataset|table)|kms_(key_ring|crypto_key)|compute_disk|spanner_(instance|database)|container_cluster|bigtable_(instance|table)|firestore_database|redis_instance|filestore_instance|pubsub_(topic|subscription)|dns_managed_zone|secret_manager_secret|artifact_registry_repository|project)$/,
  /^azurerm_(storage_account|storage_container|mssql_(server|database)|sql_database|postgresql_(server|flexible_server|database)|mysql_(server|flexible_server)|cosmosdb_account|key_vault|key_vault_key|managed_disk|kubernetes_cluster|redis_cache|dns_zone|container_registry|log_analytics_workspace|resource_group)$/,
  /^kubernetes_(namespace|persistent_volume|persistent_volume_claim|stateful_set)(_v1)?$/,
  /^(digitalocean_(database_cluster|volume|spaces_bucket)|mongodbatlas_cluster|cloudflare_zone)$/,
];
const isStateful = (type: string) => STATEFUL.some((r) => r.test(type));

const SENSITIVE_PORTS: Record<number, string> = {
  21: 'FTP', 22: 'SSH', 23: 'Telnet', 445: 'SMB', 1433: 'SQL Server', 1521: 'Oracle', 2375: 'Docker API', 2379: 'etcd', 3306: 'MySQL', 3389: 'RDP',
  5432: 'PostgreSQL', 5601: 'Kibana', 5984: 'CouchDB', 6379: 'Redis', 6443: 'Kubernetes API', 9042: 'Cassandra', 9092: 'Kafka', 9200: 'Elasticsearch',
  10250: 'kubelet', 11211: 'memcached', 27017: 'MongoDB',
};
const OPEN_CIDRS = new Set(['0.0.0.0/0', '::/0']);
const ADMIN_AWS = /:policy\/(AdministratorAccess|PowerUserAccess|IAMFullAccess|AWSOrganizationsFullAccess)$/;
const ADMIN_GCP = /^roles\/(owner|editor|iam\.securityAdmin|iam\.serviceAccountTokenCreator|iam\.serviceAccountUser|resourcemanager\.organizationAdmin|resourcemanager\.projectIamAdmin|iam\.serviceAccountKeyAdmin)$/;
const PUBLIC_MEMBERS = new Set(['allUsers', 'allAuthenticatedUsers']);

interface Ctx {
  i: number;
  address: string;
  type: string;
  action: Action;
  before: any;
  after: any;
  change: any;
  cite: (side: 'before' | 'after', path: (string | number)[], note?: string) => Evidence | null;
  citeChange: (key: string, note?: string) => Evidence;
}

function toAction(actions: string[]): Action {
  const a = new Set(actions);
  if (a.has('create') && a.has('delete')) return 'replace';
  if (a.has('delete')) return 'delete';
  if (a.has('create')) return 'create';
  if (a.has('update')) return 'update';
  if (a.has('read')) return 'read';
  return 'no-op';
}

function portLabel(from: number, to: number, protocol: string): { severity: Severity; label: string } {
  const all = protocol === '-1' || protocol === 'all' || protocol === '*' || (from <= 0 && to >= 65535);
  if (all) return { severity: 'critical', label: 'all ports' };
  const hits = Object.entries(SENSITIVE_PORTS).filter(([p]) => Number(p) >= from && Number(p) <= to);
  const range = from === to ? `port ${from}` : `ports ${from}-${to}`;
  if (hits.length) return { severity: 'critical', label: `${range} (${hits.slice(0, 3).map(([, n]) => n).join(', ')})` };
  if ((from === 80 || from === 443) && from === to) return { severity: 'low', label: range };
  return { severity: 'medium', label: range };
}

const n = (v: unknown) => (typeof v === 'number' ? v : Number(v));

export function isTerraformPlan(doc: unknown): boolean {
  return isObj(doc) && (Array.isArray(doc.resource_changes) || (typeof doc.format_version === 'string' && ('planned_values' in doc || 'configuration' in doc)));
}

export interface TerraformReviewOptions {
  prices?: PriceTables;
}

export function reviewTerraformPlan(plan: any, opts: TerraformReviewOptions = {}): Review {
  if (!isTerraformPlan(plan)) {
    throw new Error('Not a Terraform plan JSON. Produce one with: terraform plan -out=tfplan && terraform show -json tfplan > plan.json');
  }
  const prices = opts.prices ?? BUILTIN_PRICE_TABLES;
  const sink = new FindingSink();
  const notes: string[] = [];
  const changes: ResourceChange[] = [];
  const costItems: CostItem[] = [];
  const dependents: Record<string, string[]> = {};
  const { edges } = buildEdges(plan);
  const rcs: any[] = Array.isArray(plan.resource_changes) ? plan.resource_changes : [];
  if (plan.errored === true) notes.push('Terraform marked this plan as errored; it may be incomplete.');
  const drift = asArray(plan.resource_drift).length;
  if (drift) notes.push(`${drift} resource(s) changed outside Terraform since the last apply (resource_drift); the plan may revert those changes.`);
  if (!plan.configuration) notes.push('The plan has no configuration block, so dependency (blast radius) analysis was skipped.');
  let unpriced = 0;
  // config address -> actions planned for its instances (used to annotate dependents)
  const planned = new Map<string, Set<Action>>();
  for (const rc of rcs) {
    if (!isObj(rc) || !isObj(rc.change) || rc.mode === 'data') continue;
    const act = toAction(asArray<string>(rc.change.actions));
    if (act === 'no-op' || act === 'read') continue;
    const k = configAddress(String(rc.address));
    planned.set(k, (planned.get(k) ?? new Set()).add(act));
  }

  rcs.forEach((rc, i) => {
    if (!isObj(rc) || !isObj(rc.change) || rc.mode === 'data') return;
    const action = toAction(asArray<string>(rc.change.actions));
    const address = String(rc.address ?? `${rc.type}.${rc.name}`);
    const type = String(rc.type ?? '');
    changes.push({ address, type, action });
    if (action === 'no-op' || action === 'read') return;
    const base = `/resource_changes/${i}/change`;
    const isSensitive = (side: string, path: (string | number)[]) => {
      let cur: any = rc.change[`${side}_sensitive`];
      for (const seg of path) {
        if (cur === true) return true;
        if (cur === null || typeof cur !== 'object') return false;
        cur = cur[seg as any];
      }
      return cur === true;
    };
    const ctx: Ctx = {
      i, address, type, action, change: rc.change,
      before: isObj(rc.change.before) ? rc.change.before : null,
      after: isObj(rc.change.after) ? rc.change.after : null,
      cite(side, path, note) {
        const pointer = `${base}/${side}${ptr(...path)}`;
        const value = resolvePointer(plan, pointer);
        if (value === undefined) return null;
        if (isSensitive(side, path)) return { source: 'plan', pointer, note: [note, 'sensitive value hidden'].filter(Boolean).join('; ') };
        return note ? { source: 'plan', pointer, value, note } : { source: 'plan', pointer, value };
      },
      citeChange(key, note) {
        const pointer = `${base}/${key}`;
        const e: Evidence = { source: 'plan', pointer, value: resolvePointer(plan, pointer) };
        if (note) e.note = note;
        return e;
      },
    };
    const pair = (path: (string | number)[], note?: string) =>
      [ctx.cite('before', path, note ? `before: ${note}` : 'before'), ctx.cite('after', path, note ? `after: ${note}` : 'after')].filter((e): e is Evidence => !!e);

    ruleDestroy(ctx, sink, pair);
    ruleGuards(ctx, sink, pair);
    ruleIamPolicies(ctx, sink, notes);
    ruleKmsKey(ctx, sink, notes);
    ruleIamAttachments(ctx, sink);
    ruleLambdaPermission(ctx, sink, pair, notes);
    ruleNetwork(ctx, sink);
    rulePublicStorage(ctx, sink, pair);
    ruleEksEndpoint(ctx, sink, pair);
    ruleDetection(ctx, sink, pair);

    // Blast radius: what hangs off a resource that is being destroyed or recreated.
    if (action === 'replace' || action === 'delete') {
      const deps = dependentsOf(configAddress(address), edges);
      if (deps.length) {
        dependents[address] = deps.map((d) => d.from);
        const sev: Severity = deps.length >= 5 ? 'high' : deps.length >= 2 ? 'medium' : 'low';
        sink.add({
          ruleId: 'TF-BLAST-RADIUS', category: 'blast-radius', severity: sev, resource: address,
          title: `${action === 'replace' ? 'Replacing' : 'Deleting'} this resource touches ${deps.length} dependent resource(s)`,
          detail:
            `${deps.length} resource(s) reference ${configAddress(address)} directly or through another resource: ` +
            deps.slice(0, 12).map((d) => `${d.from}${planned.get(d.from) ? ` (${[...planned.get(d.from)!].join('/')} in this plan)` : ''}`).join(', ') + (deps.length > 12 ? ', …' : '') +
            '. Dependents are re-pointed, updated or recreated when the new resource gets a new ID; any that Terraform cannot move in place will see downtime.',
          evidence: [
            ctx.citeChange('actions'),
            ...deps.slice(0, 8).map((d): Evidence => ({ source: 'plan', pointer: d.pointer, value: resolvePointer(plan, d.pointer), note: `${d.from} references ${d.ref}` })),
          ],
          remediation: 'Confirm each dependent can follow the new ID without an outage, or split the change so the shared resource is migrated first.',
        });
      }
    }

    // Cost
    if (PRICED_TYPES.has(type)) {
      const b = action === 'create' ? null : price(type, ctx.before, prices);
      const a = action === 'delete' ? null : price(type, ctx.after, prices);
      if ((action !== 'create' && !b && ctx.before) || (action !== 'delete' && !a && ctx.after)) unpriced++;
      const bm = b?.monthly ?? 0, am = a?.monthly ?? 0;
      if ((b || a) && round2(bm) !== round2(am)) {
        const evidence: Evidence[] = [];
        for (const p of b?.paths ?? []) { const e = ctx.cite('before', p, 'before'); if (e) evidence.push(e); }
        for (const p of a?.paths ?? []) { const e = ctx.cite('after', p, 'after'); if (e) evidence.push(e); }
        if (!evidence.length) evidence.push(ctx.citeChange('actions'));
        costItems.push({
          resource: address,
          description: b && a ? `${b.description} → ${a.description}` : a ? `new ${a.description}` : `removed ${b!.description}`,
          beforeMonthly: round2(bm), afterMonthly: round2(am), evidence,
        });
      }
    }
  });

  if (unpriced) notes.push(`${unpriced} priced-type resource(s) use a size that is not in the built-in price table and were left out of the cost estimate.`);
  const delta = round2(costItems.reduce((s, c) => s + c.afterMonthly - c.beforeMonthly, 0));
  if (costItems.length && Math.abs(delta) >= 50) {
    const top = [...costItems].sort((a, b) => Math.abs(b.afterMonthly - b.beforeMonthly) - Math.abs(a.afterMonthly - a.beforeMonthly));
    sink.add({
      ruleId: 'TF-COST', category: 'cost', resource: top[0].resource,
      severity: delta >= 2000 ? 'high' : delta >= 300 ? 'medium' : delta > 0 ? 'low' : 'info',
      title: `Estimated run-rate change ${fmtUsd(delta)}/month`,
      detail:
        top.slice(0, 6).map((c) => `${c.resource}: ${c.description} (${fmtUsd(round2(c.afterMonthly - c.beforeMonthly))}/mo)`).join('; ') +
        (top.length > 6 ? `; and ${top.length - 6} more` : '') + '. Estimate only: ' + COST_ASSUMPTIONS,
      evidence: top.slice(0, 6).flatMap((c) => c.evidence),
      remediation: delta > 0 ? 'Check the size and count are intended and that the budget owner knows.' : undefined,
    });
  }
  return finalize('terraform', changes, sink, costItems, COST_ASSUMPTIONS, dependents, notes);
}

type Pair = (path: (string | number)[], note?: string) => Evidence[];

function ruleDestroy(c: Ctx, sink: FindingSink, pair: Pair): void {
  if (c.action !== 'delete' && c.action !== 'replace') return;
  if (c.type === 'aws_s3_bucket_public_access_block') return; // reported by the more specific public-storage rule
  const stateful = isStateful(c.type);
  const evidence: Evidence[] = [c.citeChange('actions')];
  let because = '';
  if (c.action === 'replace') {
    const paths = asArray<(string | number)[]>(c.change.replace_paths);
    if (paths.length) {
      evidence.push(c.citeChange('replace_paths', 'attributes that force replacement'));
      for (const p of paths.slice(0, 4)) evidence.push(...pair(p, p.join('.')));
      because = ` Replacement is forced by a change to ${paths.map((p) => '`' + p.join('.') + '`').join(', ')}, which the provider cannot change in place.`;
    }
  }
  const createFirst = asArray<string>(c.change.actions)[0] === 'create';
  if (stateful) {
    const extra: string[] = [];
    if (c.before?.skip_final_snapshot === true || c.after?.skip_final_snapshot === true) {
      const e = c.cite(c.after?.skip_final_snapshot === true ? 'after' : 'before', ['skip_final_snapshot'], 'no final snapshot');
      if (e) evidence.push(e);
      extra.push('No final snapshot will be taken.');
    }
    if (c.before?.force_destroy === true) {
      const e = c.cite('before', ['force_destroy'], 'force_destroy lets Terraform delete a non-empty store');
      if (e) evidence.push(e);
      extra.push('force_destroy is on, so contents are deleted with it.');
    }
    if (c.before?.deletion_protection === true && c.after?.deletion_protection !== false) {
      const e = c.cite('before', ['deletion_protection']);
      if (e) evidence.push(e);
      extra.push('Deletion protection is currently on, so the apply will fail at the delete step unless it is switched off first.');
    }
    sink.add({
      ruleId: c.action === 'replace' ? 'TF-REPLACE-STATEFUL' : 'TF-DELETE-STATEFUL', category: 'irreversible', severity: 'critical', resource: c.address,
      title: c.action === 'replace' ? `Stateful resource will be destroyed and recreated empty (${c.type})` : `Stateful resource will be destroyed (${c.type})`,
      detail:
        `Terraform plans to ${c.action === 'replace' ? 'destroy and recreate' : 'destroy'} ${c.address}. ` +
        'The data or identity it holds is not restored by re-applying.' + because + (extra.length ? ' ' + extra.join(' ') : ''),
      evidence,
      remediation:
        c.action === 'replace'
          ? 'Take and verify a backup, then migrate deliberately (snapshot-restore, import, or `moved`/`lifecycle` blocks) instead of letting the plan replace it.'
          : 'Confirm the data is no longer needed or is backed up and restorable; consider `terraform state rm` if the intent is only to stop managing it.',
    });
  } else {
    sink.add({
      ruleId: c.action === 'replace' ? 'TF-REPLACE' : 'TF-DELETE', category: 'availability',
      severity: c.action === 'replace' ? (createFirst ? 'low' : 'medium') : 'low', resource: c.address,
      title: c.action === 'replace' ? `Resource will be ${createFirst ? 'replaced (new one created first)' : 'destroyed then recreated'}` : 'Resource will be deleted',
      detail:
        (c.action === 'replace'
          ? createFirst
            ? 'The replacement is created before the old resource is destroyed, so the gap should be small, but its ID and addresses change.'
            : 'The old resource is destroyed before its replacement exists, so anything using it is interrupted, and its ID and addresses change.'
          : 'The resource is removed. It can be recreated from code, but anything using it is interrupted until then.') + because,
      evidence,
    });
  }
}

function ruleGuards(c: Ctx, sink: FindingSink, pair: Pair): void {
  if (c.action !== 'update' && c.action !== 'replace' && c.action !== 'create') return;
  const b = c.before ?? {}, a = c.after ?? {};
  const changed = (k: string, from: unknown, to: unknown) => c.action !== 'create' && b[k] === from && a[k] === to;
  for (const k of ['deletion_protection', 'enable_deletion_protection', 'deletion_protection_enabled', 'termination_protection', 'disable_api_termination']) {
    if (changed(k, true, false))
      sink.add({
        ruleId: 'TF-GUARD-REMOVED', category: 'irreversible', severity: 'high', resource: c.address, title: `Deletion protection switched off (${k})`,
        detail: `${k} goes from true to false. After this apply nothing stops a later plan, or a console click, from destroying ${c.address}.`,
        evidence: pair([k]), remediation: 'Keep protection on unless the resource is being retired in a planned, backed-up step.',
      });
  }
  if (changed('skip_final_snapshot', false, true) && c.action === 'update')
    sink.add({
      ruleId: 'TF-GUARD-REMOVED', category: 'irreversible', severity: 'medium', resource: c.address, title: 'Final snapshot on delete switched off',
      detail: 'skip_final_snapshot goes from false to true: if this database is later destroyed, no last snapshot is kept.', evidence: pair(['skip_final_snapshot']),
    });
  if (changed('force_destroy', false, true))
    sink.add({
      ruleId: 'TF-GUARD-REMOVED', category: 'irreversible', severity: 'high', resource: c.address, title: 'force_destroy switched on',
      detail: 'force_destroy goes from false to true: Terraform may now delete this store even when it still holds objects.', evidence: pair(['force_destroy']),
      remediation: 'Leave force_destroy off for anything that holds data you would miss.',
    });
  if (c.action !== 'create' && n(b.backup_retention_period) > 0 && n(a.backup_retention_period) === 0)
    sink.add({
      ruleId: 'TF-GUARD-REMOVED', category: 'irreversible', severity: 'high', resource: c.address, title: 'Automated backups switched off',
      detail: `backup_retention_period goes from ${b.backup_retention_period} to 0, which disables automated backups and deletes the existing automated ones.`,
      evidence: pair(['backup_retention_period']),
    });
  for (const k of ['storage_encrypted', 'encrypted', 'enable_key_rotation']) {
    if (changed(k, true, false))
      sink.add({
        ruleId: 'TF-ENCRYPTION-OFF', category: 'exposure', severity: 'medium', resource: c.address, title: `${k} switched off`,
        detail: `${k} goes from true to false.`, evidence: pair([k]),
      });
  }
  if (a.publicly_accessible === true && b.publicly_accessible !== true) {
    const e = c.action === 'create' ? [c.cite('after', ['publicly_accessible'])].filter((x): x is Evidence => !!x) : pair(['publicly_accessible']);
    sink.add({
      ruleId: 'TF-PUBLIC-DB', category: 'exposure', severity: c.action === 'create' ? 'high' : 'critical', resource: c.address,
      title: 'Database becomes publicly accessible',
      detail: 'publicly_accessible is set to true: the instance gets a public endpoint and is reachable from the internet wherever its security groups allow.',
      evidence: e, remediation: 'Keep databases private and reach them through the VPC, a bastion or a private link.',
    });
  }
  const vs = (x: any) => asArray<any>(x?.versioning_configuration)[0]?.status;
  if (c.type === 'aws_s3_bucket_versioning' && c.action === 'update' && vs(b) === 'Enabled' && vs(a) && vs(a) !== 'Enabled')
    sink.add({
      ruleId: 'TF-GUARD-REMOVED', category: 'irreversible', severity: 'high', resource: c.address, title: 'S3 versioning suspended',
      detail: `Bucket versioning goes from Enabled to ${vs(a)}: overwrites and deletes are no longer recoverable.`,
      evidence: pair(['versioning_configuration', 0, 'status']),
    });
}

/** Find every attribute (up to two levels deep) that holds an IAM-style policy document. */
function policyAttrs(obj: any): (string | number)[][] {
  const out: (string | number)[][] = [];
  if (!isObj(obj)) return out;
  for (const [k, v] of Object.entries(obj)) {
    if (looksLikePolicy(v)) out.push([k]);
    else if (Array.isArray(v)) v.forEach((item, idx) => isObj(item) && Object.entries(item).forEach(([k2, v2]) => looksLikePolicy(v2) && out.push([k, idx, k2])));
  }
  return out;
}

function ruleIamPolicies(c: Ctx, sink: FindingSink, notes: string[]): void {
  if (c.type === 'aws_kms_key') return; // key policies are reported by the KMS-specific rule
  if (c.action === 'delete' || !c.after) return;
  for (const [k, unknown] of Object.entries(c.change.after_unknown ?? {})) {
    if (unknown === true && /polic/i.test(k)) notes.push(`${c.address}: \`${k}\` is not known until apply, so the policy it sets could not be reviewed.`);
  }
  for (const path of policyAttrs(c.after)) {
    const afterJson = resolvePointer(c.after, ptr(...path)) as string;
    const beforeJson = c.before ? (resolvePointer(c.before, ptr(...path)) as string | undefined) : undefined;
    if (beforeJson === afterJson) continue;
    const w = policyWidening(typeof beforeJson === 'string' ? beforeJson : null, afterJson);
    if (!w || w === 'unparseable') continue;
    const attr = path.join('.');
    const trust = /assume_role_policy/.test(attr);
    const lines = w.grants.slice(0, 6).map(
      (g) => `Allow ${g.action}${g.resource !== '-' ? ` on ${g.resource}` : ''}${g.principal !== '-' ? ` to ${g.principal}` : ''}${g.conditional ? ' (with condition)' : ''} [Statement ${g.statement}]`,
    );
    const evidence = [c.cite('before', path, 'policy before'), c.cite('after', path, 'policy after')].filter((e): e is Evidence => !!e);
    sink.add({
      ruleId: 'TF-IAM-WIDENED', category: 'iam', severity: w.severity, resource: c.address,
      title: `${trust ? 'Trust policy' : 'IAM policy'} widened: ${w.headline}`,
      detail:
        `\`${attr}\` ${c.before ? 'gains' : 'is created with'} ${w.grants.length} permission(s) the previous document did not allow` +
        (lines.length ? `: ${lines.join('; ')}${w.grants.length > 6 ? `; and ${w.grants.length - 6} more` : ''}.` : '.') +
        (w.removedDenies ? ` ${w.removedDenies} explicit Deny statement(s) were removed.` : ''),
      evidence,
      remediation: 'Scope actions and resources to what the workload needs; prefer explicit ARNs and conditions over wildcards.',
    });
  }
}

function ruleKmsKey(c: Ctx, sink: FindingSink, notes: string[]): void {
  if (c.type !== 'aws_kms_key' || c.action === 'delete' || !c.after) return;
  if (c.change.after_unknown?.policy === true) {
    notes.push(`${c.address}: \`policy\` is not known until apply, so the key policy could not be reviewed.`);
    return;
  }
  const afterJson = c.after.policy;
  if (!looksLikePolicy(afterJson)) return;
  const beforeJson = looksLikePolicy(c.before?.policy) ? c.before.policy : null;
  if (beforeJson === afterJson) return;
  const found = policyWidening(beforeJson, afterJson);
  if (!found || found === 'unparseable') return;
  // A new key normally carries AWS's default key policy: kms:* for the account root, which only hands control to IAM.
  // That statement is the baseline for a created key, not a widening.
  const rootDelegation = (g: (typeof found.grants)[number]) => /^AWS:(arn:aws[a-z-]*:iam::\d{12}:root|\d{12})$/.test(g.principal) && !g.conditional;
  const grants = c.action === 'create' ? found.grants.filter((g) => !rootDelegation(g)) : found.grants;
  if (!grants.length && !found.removedDenies) return;
  const top = grants[0] ? classify(grants[0]) : null; // grants are ranked, most severe first
  const w = grants.length === found.grants.length ? found : { ...found, grants, severity: top?.severity ?? 'medium', headline: top?.why ?? found.headline };
  const lines = w.grants.slice(0, 6).map(
    (g) => `Allow ${g.action}${g.resource !== '-' ? ` on ${g.resource}` : ''}${g.principal !== '-' ? ` to ${g.principal}` : ''}${g.conditional ? ' (with condition)' : ''} [Statement ${g.statement}]`,
  );
  sink.add({
    ruleId: 'TF-KMS-WIDENED', category: 'iam', severity: w.severity, resource: c.address,
    title: `KMS key policy widened: ${w.headline}`,
    detail:
      `\`policy\` ${c.before ? 'gains' : 'is created with'} ${w.grants.length} grant(s) the previous key policy did not allow` +
      (lines.length ? `: ${lines.join('; ')}${w.grants.length > 6 ? `; and ${w.grants.length - 6} more` : ''}.` : '.') +
      (w.removedDenies ? ` ${w.removedDenies} explicit Deny statement(s) were removed.` : ''),
    evidence: [c.cite('before', ['policy'], 'key policy before'), c.cite('after', ['policy'], 'key policy after')].filter((e): e is Evidence => !!e),
    remediation: 'Restrict the key policy to the principals and actions that need to use or administer the key; prefer explicit ARNs and conditions.',
  });
}

function ruleIamAttachments(c: Ctx, sink: FindingSink): void {
  if (c.action === 'delete' || !c.after) return;
  const a = c.after, b = c.before ?? {};
  if (typeof a.policy_arn === 'string' && ADMIN_AWS.test(a.policy_arn) && a.policy_arn !== b.policy_arn) {
    const who = a.role ?? a.user ?? a.group ?? asArray(a.roles).concat(asArray(a.users), asArray(a.groups)).join(', ');
    sink.add({
      ruleId: 'TF-IAM-ADMIN', category: 'iam', severity: /AdministratorAccess|IAMFullAccess|Organizations/.test(a.policy_arn) ? 'critical' : 'high', resource: c.address,
      title: `Managed policy ${a.policy_arn.split('/').pop()} attached${who ? ` to ${who}` : ''}`,
      detail: `${c.address} attaches ${a.policy_arn}. Whatever can assume this identity gets that level of control over the account.`,
      evidence: [c.cite('after', ['policy_arn']), c.cite('after', [a.role !== undefined ? 'role' : a.user !== undefined ? 'user' : 'group'])].filter((e): e is Evidence => !!e),
      remediation: 'Attach a policy scoped to the actions and resources this identity actually uses.',
    });
  }
  if (/^google_.*_iam_(member|binding)$/.test(c.type)) {
    const members = asArray<string>(a.member ?? a.members);
    const oldMembers = new Set(asArray<string>(b.member ?? b.members));
    const fresh = members.filter((m) => !oldMembers.has(m) || a.role !== b.role);
    const pub = fresh.filter((m) => PUBLIC_MEMBERS.has(m));
    const mkey = a.member !== undefined ? 'member' : 'members';
    if (pub.length)
      sink.add({
        ruleId: 'TF-IAM-PUBLIC', category: 'exposure', severity: 'critical', resource: c.address, title: `${a.role} granted to ${pub.join(', ')}`,
        detail: `${pub.join(', ')} means anyone on the internet${pub.includes('allAuthenticatedUsers') ? ' (or anyone with a Google account)' : ''}.`,
        evidence: [c.cite('after', [mkey]), c.cite('after', ['role'])].filter((e): e is Evidence => !!e),
      });
    if (typeof a.role === 'string' && ADMIN_GCP.test(a.role) && fresh.length)
      sink.add({
        ruleId: 'TF-IAM-ADMIN', category: 'iam', severity: /owner|organizationAdmin|securityAdmin|projectIamAdmin/.test(a.role) ? 'critical' : 'high', resource: c.address,
        title: `${a.role} granted to ${fresh.slice(0, 3).join(', ')}`,
        detail: `${a.role} is a broad or privilege-escalating role. New member(s): ${fresh.join(', ')}.`,
        evidence: [c.cite('after', ['role']), c.cite('after', [mkey])].filter((e): e is Evidence => !!e),
        remediation: 'Grant a predefined or custom role limited to the needed permissions.',
      });
  }
  if (c.type === 'azurerm_role_assignment' && /^(Owner|Contributor|User Access Administrator)$/.test(a.role_definition_name ?? '') && a.role_definition_name !== b.role_definition_name)
    sink.add({
      ruleId: 'TF-IAM-ADMIN', category: 'iam', severity: a.role_definition_name === 'Contributor' ? 'high' : 'critical', resource: c.address,
      title: `${a.role_definition_name} role assigned`, detail: `${c.address} assigns the built-in ${a.role_definition_name} role${a.scope ? ` at scope ${a.scope}` : ''}.`,
      evidence: [c.cite('after', ['role_definition_name']), c.cite('after', ['scope'])].filter((e): e is Evidence => !!e),
    });
}

interface OpenRule { from: number; to: number; protocol: string; cidr: string; path: (string | number)[]; key: string }

function openIngress(type: string, v: any): OpenRule[] {
  const out: OpenRule[] = [];
  if (!isObj(v)) return out;
  const push = (from: unknown, to: unknown, protocol: unknown, cidrs: unknown, path: (string | number)[]) => {
    asArray<string>(cidrs as any).forEach((cidr, ci) => {
      if (!OPEN_CIDRS.has(cidr)) return;
      const proto = String(protocol ?? 'tcp');
      const f = from == null ? 0 : n(from), t = to == null ? 65535 : n(to);
      out.push({ from: f, to: t, protocol: proto, cidr, path: Array.isArray(cidrs) ? [...path, ci] : path, key: `${proto}|${f}|${t}|${cidr}` });
    });
  };
  if (type === 'aws_security_group' || type === 'aws_default_security_group')
    asArray<any>(v.ingress).forEach((r, ri) => {
      if (!isObj(r)) return;
      push(r.from_port, r.to_port, r.protocol, r.cidr_blocks, ['ingress', ri, 'cidr_blocks']);
      push(r.from_port, r.to_port, r.protocol, r.ipv6_cidr_blocks, ['ingress', ri, 'ipv6_cidr_blocks']);
    });
  else if (type === 'aws_security_group_rule' && v.type === 'ingress') {
    push(v.from_port, v.to_port, v.protocol, v.cidr_blocks, ['cidr_blocks']);
    push(v.from_port, v.to_port, v.protocol, v.ipv6_cidr_blocks, ['ipv6_cidr_blocks']);
  } else if (type === 'aws_vpc_security_group_ingress_rule') {
    push(v.from_port, v.to_port, v.ip_protocol, v.cidr_ipv4, ['cidr_ipv4']);
    push(v.from_port, v.to_port, v.ip_protocol, v.cidr_ipv6, ['cidr_ipv6']);
  } else if (type === 'google_compute_firewall' && (v.direction ?? 'INGRESS') === 'INGRESS' && v.disabled !== true) {
    asArray<any>(v.allow).forEach((al) => {
      if (!isObj(al)) return;
      const ports = asArray<string>(al.ports);
      if (!ports.length) push(0, 65535, al.protocol === 'all' ? '-1' : al.protocol, v.source_ranges, ['source_ranges']);
      for (const p of ports) {
        const [f, t] = String(p).split('-');
        push(f, t ?? f, al.protocol, v.source_ranges, ['source_ranges']);
      }
    });
  } else if (type === 'azurerm_network_security_rule' && v.direction === 'Inbound' && v.access === 'Allow' && ['*', '0.0.0.0/0', 'Internet', 'internet', 'Any'].includes(v.source_address_prefix)) {
    const [f, t] = String(v.destination_port_range ?? '*').split('-');
    const all = f === '*';
    out.push({ from: all ? 0 : n(f), to: all ? 65535 : n(t ?? f), protocol: String(v.protocol ?? '*').toLowerCase() === '*' ? 'any' : String(v.protocol), cidr: v.source_address_prefix, path: ['source_address_prefix'], key: `${v.protocol}|${f}|${t}|open` });
  }
  return out;
}

function ruleNetwork(c: Ctx, sink: FindingSink): void {
  if (c.action === 'delete' || !c.after) return;
  const old = new Set(openIngress(c.type, c.before).map((r) => r.key));
  for (const r of openIngress(c.type, c.after)) {
    if (old.has(r.key)) continue;
    const { severity, label } = portLabel(r.from, r.to, r.protocol);
    const rulePath = r.path.slice(0, c.type.startsWith('aws_security_group') && r.path[0] === 'ingress' ? 2 : 0);
    const evidence = [c.cite('after', r.path, `source ${r.cidr}`)];
    if (rulePath.length) evidence.push(c.cite('after', [...rulePath, 'from_port']), c.cite('after', [...rulePath, 'to_port']));
    sink.add({
      ruleId: 'TF-PUBLIC-INGRESS', category: 'exposure', severity, resource: c.address, title: `Opens ${label} to the internet (${r.cidr})`,
      detail: `A new inbound rule allows ${r.protocol === '-1' ? 'any protocol' : r.protocol} ${label} from ${r.cidr}. The previous version of this resource had no such rule.`,
      evidence: evidence.filter((e): e is Evidence => !!e),
      remediation: severity === 'low' ? undefined : 'Restrict the source to known ranges, a VPN or a bastion security group.',
    });
  }
}

function ruleLambdaPermission(c: Ctx, sink: FindingSink, pair: Pair, notes: string[]): void {
  if (c.type !== 'aws_lambda_permission' || c.action === 'delete' || !c.after) return;
  const a = c.after, b = c.before ?? {}, unknown = c.change.after_unknown ?? {};
  if (a.principal !== '*' || a.source_arn != null || a.source_account != null) return;
  if (unknown.source_arn === true || unknown.source_account === true) {
    notes.push(`${c.address}: \`source_arn\`/\`source_account\` is not known until apply, so the wildcard principal could not be fully reviewed.`);
    return;
  }
  if (b.principal === '*' && b.source_arn == null && b.source_account == null) return; // already this open before
  const evidence = (c.action === 'create' ? [c.cite('after', ['principal'])] : pair(['principal'])).concat(
    c.cite('after', ['action'], 'granted action'),
    c.cite('before', ['source_arn'], 'restriction dropped'),
    c.cite('before', ['source_account'], 'restriction dropped'),
  );
  sink.add({
    ruleId: 'TF-LAMBDA-PUBLIC', category: 'iam', severity: 'high', resource: c.address,
    title: 'Lambda permission granted to every AWS principal',
    detail:
      '`principal` is "*" with no `source_arn` or `source_account` to restrict the caller, so any AWS account can perform the granted action on this function. ' +
      (c.before ? 'The previous version of this resource was not this open.' : 'The permission is newly created.'),
    evidence: evidence.filter((e): e is Evidence => !!e),
    remediation: 'Set `principal` to the service or account that needs access and pin it with `source_arn` or `source_account`.',
  });
}

function vpcConfigOf(v: any): { cfg: Record<string, any>; path: (string | number)[] } | null {
  if (!isObj(v)) return null;
  if (Array.isArray(v.vpc_config)) {
    const cfg = v.vpc_config[0];
    return isObj(cfg) ? { cfg, path: ['vpc_config', 0] } : null;
  }
  return isObj(v.vpc_config) ? { cfg: v.vpc_config, path: ['vpc_config'] } : null;
}

function ruleEksEndpoint(c: Ctx, sink: FindingSink, pair: Pair): void {
  if (c.type !== 'aws_eks_cluster' || c.action === 'delete' || !c.after) return;
  const a = vpcConfigOf(c.after);
  if (!a) return;
  const open = (v: ReturnType<typeof vpcConfigOf>) => !!v && v.cfg.endpoint_public_access === true && asArray<string>(v.cfg.public_access_cidrs).includes('0.0.0.0/0');
  if (!open(a) || open(vpcConfigOf(c.before))) return; // already open before the change
  const idx = asArray<string>(a.cfg.public_access_cidrs).indexOf('0.0.0.0/0');
  const evidence = [
    ...(c.action === 'create' ? [c.cite('after', [...a.path, 'endpoint_public_access'])] : pair([...a.path, 'endpoint_public_access'])),
    c.cite('after', [...a.path, 'public_access_cidrs', idx], '0.0.0.0/0 lets any address reach the API endpoint'),
  ];
  sink.add({
    ruleId: 'TF-EKS-PUBLIC-ENDPOINT', category: 'exposure', severity: 'critical', resource: c.address,
    title: 'EKS Kubernetes API endpoint opened to the internet (0.0.0.0/0)',
    detail:
      `\`vpc_config.endpoint_public_access\` is true and \`public_access_cidrs\` includes 0.0.0.0/0, so the cluster's API server accepts connections from any address. ` +
      (c.before ? 'The previous version of this resource was not this open.' : 'The cluster is newly created.'),
    evidence: evidence.filter((e): e is Evidence => !!e),
    remediation: 'Restrict `public_access_cidrs` to known ranges, or keep the endpoint private and reach it over the VPC or a bastion.',
  });
}

function ruleDetection(c: Ctx, sink: FindingSink, pair: Pair): void {
  if (c.action !== 'update' && c.action !== 'replace') return;
  const b = c.before ?? {}, a = c.after ?? {};
  const off = (k: string) => b[k] === true && a[k] === false;
  if (c.type === 'aws_cloudtrail') {
    if (off('enable_logging'))
      sink.add({
        ruleId: 'TF-DETECTION-OFF', category: 'exposure', severity: 'high', resource: c.address, title: 'CloudTrail logging switched off',
        detail: 'enable_logging goes from true to false: this trail stops recording API activity, so changes in this account (including this one) are no longer audited.',
        evidence: pair(['enable_logging']),
        remediation: 'Keep logging on; use event selectors to reduce volume instead of disabling the trail.',
      });
    if (off('is_multi_region_trail'))
      sink.add({
        ruleId: 'TF-DETECTION-OFF', category: 'exposure', severity: 'medium', resource: c.address, title: 'CloudTrail trail narrowed to one region',
        detail: 'is_multi_region_trail goes from true to false: activity in every other region stops being recorded by this trail.',
        evidence: pair(['is_multi_region_trail']),
      });
  }
  if (c.type === 'aws_guardduty_detector' && off('enable'))
    sink.add({
      ruleId: 'TF-DETECTION-OFF', category: 'exposure', severity: 'high', resource: c.address, title: 'GuardDuty threat detection switched off',
      detail: 'enable goes from true to false: continuous monitoring for this region stops and findings are no longer produced.',
      evidence: pair(['enable']),
      remediation: 'Keep the detector enabled; tune the finding types instead of disabling it.',
    });
}

function rulePublicStorage(c: Ctx, sink: FindingSink, pair: Pair): void {
  const FLAGS = ['block_public_acls', 'block_public_policy', 'ignore_public_acls', 'restrict_public_buckets'];
  if (c.type === 'aws_s3_bucket_public_access_block') {
    if (c.action === 'delete') {
      sink.add({
        ruleId: 'TF-PUBLIC-STORAGE', category: 'exposure', severity: 'high', resource: c.address, title: 'S3 public access block removed',
        detail: `The public access block on bucket ${c.before?.bucket ?? ''} is deleted. Bucket policies and ACLs can then make objects public.`,
        evidence: [c.citeChange('actions'), ...FLAGS.map((f) => c.cite('before', [f], 'current setting'))].filter((e): e is Evidence => !!e),
        remediation: 'Keep the public access block; serve public content through a CDN with origin access control instead.',
      });
    } else if (c.action === 'update') {
      const off = FLAGS.filter((f) => c.before?.[f] === true && c.after?.[f] === false);
      if (off.length)
        sink.add({
          ruleId: 'TF-PUBLIC-STORAGE', category: 'exposure', severity: 'high', resource: c.address, title: `S3 public access block loosened (${off.join(', ')})`,
          detail: `${off.join(', ')} go from true to false.`, evidence: off.flatMap((f) => pair([f])),
        });
    }
  }
  if ((c.type === 'aws_s3_bucket_acl' || c.type === 'aws_s3_bucket') && c.after && /^public-read/.test(c.after.acl ?? '') && c.before?.acl !== c.after.acl)
    sink.add({
      ruleId: 'TF-PUBLIC-STORAGE', category: 'exposure', severity: 'critical', resource: c.address, title: `Bucket ACL set to ${c.after.acl}`,
      detail: `The canned ACL ${c.after.acl} lets anyone on the internet ${c.after.acl === 'public-read-write' ? 'read and write' : 'list and read'} the bucket.`,
      evidence: pair(['acl']),
    });
}
