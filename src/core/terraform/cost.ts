/**
 * Indicative monthly list prices in USD (on-demand, Linux, us-east-1 / us-central1, 730 h per month).
 * This is a small built-in table so the review can say "roughly how much", not a billing tool.
 * Anything not in the table is reported as "not priced" rather than guessed.
 */
const H = 730;
const hourly = (t: Record<string, number>) => Object.fromEntries(Object.entries(t).map(([k, v]) => [k, v * H]));

export const EC2 = hourly({
  't3.nano': 0.0052, 't3.micro': 0.0104, 't3.small': 0.0208, 't3.medium': 0.0416, 't3.large': 0.0832, 't3.xlarge': 0.1664, 't3.2xlarge': 0.3328,
  't3a.micro': 0.0094, 't3a.small': 0.0188, 't3a.medium': 0.0376, 't3a.large': 0.0752,
  't4g.micro': 0.0084, 't4g.small': 0.0168, 't4g.medium': 0.0336, 't4g.large': 0.0672,
  'm5.large': 0.096, 'm5.xlarge': 0.192, 'm5.2xlarge': 0.384, 'm5.4xlarge': 0.768, 'm5.8xlarge': 1.536,
  'm6i.large': 0.096, 'm6i.xlarge': 0.192, 'm6i.2xlarge': 0.384, 'm6i.4xlarge': 0.768,
  'm7g.large': 0.0816, 'm7g.xlarge': 0.1632, 'm7g.2xlarge': 0.3264,
  'c5.large': 0.085, 'c5.xlarge': 0.17, 'c5.2xlarge': 0.34, 'c5.4xlarge': 0.68,
  'c6i.large': 0.085, 'c6i.xlarge': 0.17, 'c6i.2xlarge': 0.34,
  'r5.large': 0.126, 'r5.xlarge': 0.252, 'r5.2xlarge': 0.504, 'r5.4xlarge': 1.008,
  'r6i.large': 0.126, 'r6i.xlarge': 0.252, 'r6i.2xlarge': 0.504,
  'g4dn.xlarge': 0.526, 'g5.xlarge': 1.006, 'p3.2xlarge': 3.06,
});
export const RDS = hourly({
  'db.t3.micro': 0.018, 'db.t3.small': 0.036, 'db.t3.medium': 0.072, 'db.t3.large': 0.145, 'db.t3.xlarge': 0.29,
  'db.t4g.micro': 0.016, 'db.t4g.small': 0.032, 'db.t4g.medium': 0.065, 'db.t4g.large': 0.129,
  'db.m5.large': 0.178, 'db.m5.xlarge': 0.356, 'db.m5.2xlarge': 0.712, 'db.m5.4xlarge': 1.424,
  'db.m6g.large': 0.159, 'db.m6g.xlarge': 0.318,
  'db.r5.large': 0.25, 'db.r5.xlarge': 0.5, 'db.r5.2xlarge': 1.0, 'db.r5.4xlarge': 2.0,
  'db.r6g.large': 0.225, 'db.r6g.xlarge': 0.45, 'db.r6g.2xlarge': 0.9,
});
export const ELASTICACHE = hourly({
  'cache.t3.micro': 0.017, 'cache.t3.small': 0.034, 'cache.t3.medium': 0.068,
  'cache.m5.large': 0.156, 'cache.m5.xlarge': 0.311, 'cache.r5.large': 0.216, 'cache.r5.xlarge': 0.431,
});
export const GCE = hourly({
  'e2-micro': 0.0084, 'e2-small': 0.0168, 'e2-medium': 0.0335, 'e2-standard-2': 0.067, 'e2-standard-4': 0.134, 'e2-standard-8': 0.268,
  'n2-standard-2': 0.0971, 'n2-standard-4': 0.1942, 'n2-standard-8': 0.3885, 'n1-standard-1': 0.0475, 'n1-standard-2': 0.095, 'n1-standard-4': 0.19,
});
const EBS_GB: Record<string, number> = { gp3: 0.08, gp2: 0.1, io1: 0.125, io2: 0.125, st1: 0.045, sc1: 0.015, standard: 0.05 };
const RDS_GB: Record<string, number> = { gp2: 0.115, gp3: 0.115, io1: 0.125, io2: 0.125, standard: 0.1 };

export const COST_ASSUMPTIONS =
  'Indicative on-demand list prices (USD, us-east-1 / us-central1, 730 h/month) from a small built-in table. ' +
  'Excludes data transfer, requests, IOPS, licences, reserved or spot pricing, and anything not in the table. Treat as an order-of-magnitude estimate.';

export interface Priced {
  monthly: number;
  description: string;
  /** Attribute paths (relative to before/after) that drove the price. */
  paths: (string | number)[][];
}

const num = (v: unknown, d = 0) => (typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' && !isNaN(Number(v)) ? Number(v) : d);
const first = (v: any) => (Array.isArray(v) ? v[0] : v);

/** Price one resource state (the `before` or `after` object). Returns null when the type or size is not in the table. */
export function price(type: string, v: any): Priced | null {
  if (!v || typeof v !== 'object') return null;
  switch (type) {
    case 'aws_instance': {
      const p = EC2[v.instance_type];
      return p === undefined ? null : { monthly: p, description: `EC2 ${v.instance_type}`, paths: [['instance_type']] };
    }
    case 'aws_db_instance': {
      const p = RDS[v.instance_class];
      if (p === undefined) return null;
      const az = v.multi_az === true ? 2 : 1;
      const gb = num(v.allocated_storage);
      const storage = gb * (RDS_GB[v.storage_type] ?? 0.115) * az;
      const paths: (string | number)[][] = [['instance_class']];
      if (v.multi_az !== undefined) paths.push(['multi_az']);
      if (gb) paths.push(['allocated_storage']);
      return { monthly: p * az + storage, description: `RDS ${v.instance_class}${az === 2 ? ' Multi-AZ' : ''}${gb ? ` + ${gb} GB` : ''}`, paths };
    }
    case 'aws_rds_cluster_instance': {
      const p = RDS[v.instance_class];
      return p === undefined ? null : { monthly: p * 1.15, description: `Aurora ${v.instance_class}`, paths: [['instance_class']] };
    }
    case 'aws_elasticache_cluster': {
      const p = ELASTICACHE[v.node_type];
      const n = num(v.num_cache_nodes, 1);
      return p === undefined ? null : { monthly: p * n, description: `ElastiCache ${n} x ${v.node_type}`, paths: [['node_type'], ['num_cache_nodes']] };
    }
    case 'aws_nat_gateway':
      return { monthly: 0.045 * H, description: 'NAT gateway (hourly charge only)', paths: [] };
    case 'aws_lb':
    case 'aws_alb':
      return { monthly: 0.0225 * H, description: 'Load balancer (hourly charge only)', paths: [] };
    case 'aws_eks_cluster':
      return { monthly: 0.1 * H, description: 'EKS control plane', paths: [] };
    case 'aws_eks_node_group': {
      const t = first(v.instance_types);
      const n = num(first(v.scaling_config)?.desired_size);
      const p = EC2[t];
      return p === undefined || !n ? null : { monthly: p * n, description: `EKS nodes ${n} x ${t}`, paths: [['instance_types', 0], ['scaling_config', 0, 'desired_size']] };
    }
    case 'aws_ebs_volume': {
      const gb = num(v.size);
      const t = v.type ?? 'gp2';
      return !gb || EBS_GB[t] === undefined ? null : { monthly: gb * EBS_GB[t], description: `EBS ${gb} GB ${t}`, paths: [['size'], ['type']] };
    }
    case 'google_compute_instance': {
      const p = GCE[v.machine_type];
      return p === undefined ? null : { monthly: p, description: `GCE ${v.machine_type}`, paths: [['machine_type']] };
    }
    case 'google_container_node_pool': {
      const t = first(v.node_config)?.machine_type;
      const n = num(v.node_count);
      const p = GCE[t];
      return p === undefined || !n ? null : { monthly: p * n, description: `GKE nodes ${n} x ${t} (per zone)`, paths: [['node_count'], ['node_config', 0, 'machine_type']] };
    }
    default:
      return null;
  }
}

export const PRICED_TYPES = new Set([
  'aws_instance', 'aws_db_instance', 'aws_rds_cluster_instance', 'aws_elasticache_cluster', 'aws_nat_gateway', 'aws_lb', 'aws_alb',
  'aws_eks_cluster', 'aws_eks_node_group', 'aws_ebs_volume', 'google_compute_instance', 'google_container_node_pool',
]);
