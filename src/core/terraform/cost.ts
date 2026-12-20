/**
 * Indicative monthly list prices in USD (on-demand, Linux, us-east-1 / us-central1 / Azure East US, 730 h per month).
 * This is a small built-in table so the review can say "roughly how much", not a billing tool.
 * Cloud SQL and Azure VM entries are indicative order-of-magnitude figures (Azure Windows includes an
 * approximate licence uplift), not quotes from a provider price list.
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
/** Indicative Cloud SQL monthly prices (us-central1, on-demand, single zone). */
export const CLOUDSQL: Record<string, number> = {
  'db-f1-micro': 9, 'db-g1-small': 26,
  'db-n1-standard-1': 50, 'db-n1-standard-2': 100, 'db-n1-standard-4': 200, 'db-n1-standard-8': 400, 'db-n1-standard-16': 800,
  'db-n1-highmem-2': 130, 'db-n1-highmem-4': 260, 'db-n1-highmem-8': 520,
  'db-n1-highcpu-2': 70, 'db-n1-highcpu-4': 140, 'db-n1-highcpu-8': 280,
};
/** Indicative Azure Linux VM monthly prices (East US, pay-as-you-go). */
export const AZURE_LINUX_VM: Record<string, number> = {
  'Standard_B1ls': 3.8, 'Standard_B1s': 7.6, 'Standard_B2s': 30.4, 'Standard_B2ms': 60.8, 'Standard_B4ms': 121.6,
  'Standard_D2s_v3': 70.1, 'Standard_D4s_v3': 140.2, 'Standard_D8s_v3': 280.3,
  'Standard_D2s_v5': 70.1, 'Standard_D4s_v5': 140.2, 'Standard_D8s_v5': 280.3,
  'Standard_E2s_v3': 92, 'Standard_E4s_v3': 184, 'Standard_F2s_v2': 60.7, 'Standard_F4s_v2': 121.5,
};
/** Indicative Azure Windows VM monthly prices (East US, pay-as-you-go, approximate licence uplift included). */
export const AZURE_WINDOWS_VM: Record<string, number> = {
  'Standard_B1ls': 12, 'Standard_B1s': 16, 'Standard_B2s': 45, 'Standard_B2ms': 90, 'Standard_B4ms': 180,
  'Standard_D2s_v3': 175, 'Standard_D4s_v3': 350, 'Standard_D8s_v3': 700,
  'Standard_D2s_v5': 175, 'Standard_D4s_v5': 350, 'Standard_D8s_v5': 700,
  'Standard_E2s_v3': 210, 'Standard_E4s_v3': 420, 'Standard_F2s_v2': 150, 'Standard_F4s_v2': 300,
};
const EBS_GB: Record<string, number> = { gp3: 0.08, gp2: 0.1, io1: 0.125, io2: 0.125, st1: 0.045, sc1: 0.015, standard: 0.05 };
const RDS_GB: Record<string, number> = { gp2: 0.115, gp3: 0.115, io1: 0.125, io2: 0.125, standard: 0.1 };

export type PriceTableKey =
  | 'aws_instance'
  | 'aws_db_instance'
  | 'aws_elasticache_cluster'
  | 'google_compute_instance'
  | 'google_sql_database_instance'
  | 'azurerm_linux_virtual_machine'
  | 'azurerm_windows_virtual_machine';

export type PriceTables = Record<PriceTableKey, Record<string, number>>;

/** Built-in monthly USD price tables, keyed by the canonical resource type used to price that family. */
export const BUILTIN_PRICE_TABLES: PriceTables = {
  aws_instance: EC2,
  aws_db_instance: RDS,
  aws_elasticache_cluster: ELASTICACHE,
  google_compute_instance: GCE,
  google_sql_database_instance: CLOUDSQL,
  azurerm_linux_virtual_machine: AZURE_LINUX_VM,
  azurerm_windows_virtual_machine: AZURE_WINDOWS_VM,
};

const TABLE_FOR_TYPE: Record<string, PriceTableKey> = {
  aws_instance: 'aws_instance',
  aws_eks_node_group: 'aws_instance',
  aws_db_instance: 'aws_db_instance',
  aws_rds_cluster_instance: 'aws_db_instance',
  aws_elasticache_cluster: 'aws_elasticache_cluster',
  google_compute_instance: 'google_compute_instance',
  google_container_node_pool: 'google_compute_instance',
  google_sql_database_instance: 'google_sql_database_instance',
  azurerm_linux_virtual_machine: 'azurerm_linux_virtual_machine',
  azurerm_windows_virtual_machine: 'azurerm_windows_virtual_machine',
};

const TABLE_ALIASES: Record<string, PriceTableKey> = {
  EC2: 'aws_instance', RDS: 'aws_db_instance', ELASTICACHE: 'aws_elasticache_cluster', GCE: 'google_compute_instance',
  CLOUDSQL: 'google_sql_database_instance', AZURE_LINUX_VM: 'azurerm_linux_virtual_machine', AZURE_WINDOWS_VM: 'azurerm_windows_virtual_machine',
};

/**
 * Merge a user-supplied monthly USD table over the built-in one.
 * The JSON is keyed by Terraform resource type (e.g. "aws_instance": {"m8g.xlarge": 210}),
 * and each size entry overrides or adds to that family's built-in table.
 */
export function mergePrices(overrides: unknown): PriceTables {
  if (!overrides || typeof overrides !== 'object' || Array.isArray(overrides)) {
    throw new Error('Price table must be a JSON object keyed by Terraform resource type');
  }
  const merged = Object.fromEntries(
    (Object.keys(BUILTIN_PRICE_TABLES) as PriceTableKey[]).map((k) => [k, { ...BUILTIN_PRICE_TABLES[k] }]),
  ) as PriceTables;
  for (const [type, sizes] of Object.entries(overrides as Record<string, unknown>)) {
    const key = TABLE_FOR_TYPE[type] ?? TABLE_ALIASES[type];
    if (!key) {
      throw new Error(`Unknown resource type in price table: ${type}. Supported: ${Object.keys(TABLE_FOR_TYPE).join(', ')}`);
    }
    if (!sizes || typeof sizes !== 'object' || Array.isArray(sizes)) {
      throw new Error(`Price table for ${type} must be an object mapping size to monthly USD`);
    }
    for (const [size, price] of Object.entries(sizes as Record<string, unknown>)) {
      if (typeof price !== 'number' || !Number.isFinite(price) || price < 0) {
        throw new Error(`Price for ${type} ${size} must be a non-negative number (monthly USD)`);
      }
      merged[key][size] = price;
    }
  }
  return merged;
}

export const COST_ASSUMPTIONS =
  'Indicative on-demand list prices (USD, us-east-1 / us-central1 / Azure East US, 730 h/month) from a small built-in table ' +
  '(or a user-supplied --prices table). Cloud SQL and Azure VM prices are indicative order-of-magnitude figures. ' +
  'Excludes data transfer, requests, IOPS, licences (except an approximate Azure Windows uplift), reserved or spot pricing, and anything not in the table. Treat as an order-of-magnitude estimate.';

export interface Priced {
  monthly: number;
  description: string;
  /** Attribute paths (relative to before/after) that drove the price. */
  paths: (string | number)[][];
}

const num = (v: unknown, d = 0) => (typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' && !isNaN(Number(v)) ? Number(v) : d);
const first = (v: any) => (Array.isArray(v) ? v[0] : v);

/** Price one resource state (the `before` or `after` object). Returns null when the type or size is not in the table. */
export function price(type: string, v: any, prices: PriceTables = BUILTIN_PRICE_TABLES): Priced | null {
  if (!v || typeof v !== 'object') return null;
  switch (type) {
    case 'aws_instance': {
      const p = prices.aws_instance[v.instance_type];
      return p === undefined ? null : { monthly: p, description: `EC2 ${v.instance_type}`, paths: [['instance_type']] };
    }
    case 'aws_db_instance': {
      const p = prices.aws_db_instance[v.instance_class];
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
      const p = prices.aws_db_instance[v.instance_class];
      return p === undefined ? null : { monthly: p * 1.15, description: `Aurora ${v.instance_class}`, paths: [['instance_class']] };
    }
    case 'aws_elasticache_cluster': {
      const p = prices.aws_elasticache_cluster[v.node_type];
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
      const p = prices.aws_instance[t];
      return p === undefined || !n ? null : { monthly: p * n, description: `EKS nodes ${n} x ${t}`, paths: [['instance_types', 0], ['scaling_config', 0, 'desired_size']] };
    }
    case 'aws_ebs_volume': {
      const gb = num(v.size);
      const t = v.type ?? 'gp2';
      return !gb || EBS_GB[t] === undefined ? null : { monthly: gb * EBS_GB[t], description: `EBS ${gb} GB ${t}`, paths: [['size'], ['type']] };
    }
    case 'google_compute_instance': {
      const p = prices.google_compute_instance[v.machine_type];
      return p === undefined ? null : { monthly: p, description: `GCE ${v.machine_type}`, paths: [['machine_type']] };
    }
    case 'google_container_node_pool': {
      const t = first(v.node_config)?.machine_type;
      const n = num(v.node_count);
      const p = prices.google_compute_instance[t];
      return p === undefined || !n ? null : { monthly: p * n, description: `GKE nodes ${n} x ${t} (per zone)`, paths: [['node_count'], ['node_config', 0, 'machine_type']] };
    }
    case 'google_sql_database_instance': {
      const settings = first(v.settings);
      const inSettings = settings && typeof settings === 'object' && typeof settings.tier === 'string';
      const tier = inSettings ? settings.tier : typeof v.tier === 'string' ? v.tier : undefined;
      const p = tier === undefined ? undefined : prices.google_sql_database_instance[tier];
      if (p === undefined) return null;
      const path: (string | number)[] = inSettings ? (Array.isArray(v.settings) ? ['settings', 0, 'tier'] : ['settings', 'tier']) : ['tier'];
      return { monthly: p, description: `Cloud SQL ${tier} (indicative)`, paths: [path] };
    }
    case 'azurerm_linux_virtual_machine':
    case 'azurerm_windows_virtual_machine': {
      const p = prices[type][v.size];
      if (p === undefined) return null;
      const os = type === 'azurerm_windows_virtual_machine' ? 'Windows' : 'Linux';
      return { monthly: p, description: `Azure ${os} VM ${v.size} (indicative)`, paths: [['size']] };
    }
    default:
      return null;
  }
}

export const PRICED_TYPES = new Set([
  'aws_instance', 'aws_db_instance', 'aws_rds_cluster_instance', 'aws_elasticache_cluster', 'aws_nat_gateway', 'aws_lb', 'aws_alb',
  'aws_eks_cluster', 'aws_eks_node_group', 'aws_ebs_volume', 'google_compute_instance', 'google_container_node_pool',
  'google_sql_database_instance', 'azurerm_linux_virtual_machine', 'azurerm_windows_virtual_machine',
]);
