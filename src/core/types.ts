export type Severity = 'critical' | 'high' | 'medium' | 'low' | 'info';
export type Category = 'irreversible' | 'iam' | 'exposure' | 'blast-radius' | 'cost' | 'availability';
export type Verdict = 'block' | 'review-carefully' | 'review' | 'low-risk';
export type Action = 'create' | 'update' | 'replace' | 'delete' | 'no-op' | 'read';

/** A citation into the input. Every finding carries at least one. */
export interface Evidence {
  /** Label of the input the pointer resolves in, e.g. "plan" or "after". */
  source: string;
  /** RFC 6901 JSON pointer into the parsed input document (for YAML: into the cited object). */
  pointer: string;
  /** 1-based line number in the source file, when known (YAML inputs). */
  line?: number;
  /** For directory inputs: the file the line number refers to. */
  file?: string;
  /** For YAML inputs: index of the document the pointer resolves in. */
  doc?: number;
  /** Value at the pointer (or the paired "before" value when source differs). */
  value?: unknown;
  note?: string;
}

export interface Finding {
  id: string;
  ruleId: string;
  title: string;
  severity: Severity;
  category: Category;
  /** Terraform address or kind/namespace/name. */
  resource: string;
  detail: string;
  evidence: Evidence[];
  remediation?: string;
  /** 0..1 contribution to the overall risk score. */
  weight: number;
}

export interface ResourceChange {
  address: string;
  type: string;
  action: Action;
}

export interface CostItem {
  resource: string;
  description: string;
  beforeMonthly: number;
  afterMonthly: number;
  evidence: Evidence[];
}

export interface Review {
  tool: 'risklens';
  version: string;
  kind: 'terraform' | 'kubernetes';
  verdict: Verdict;
  /** 0..100 */
  score: number;
  counts: Record<Severity, number>;
  actions: Record<Action, number>;
  changes: ResourceChange[];
  findings: Finding[];
  cost: { monthlyDelta: number; currency: 'USD'; items: CostItem[]; assumptions: string };
  /** address -> addresses that depend on it (transitively). Only for changed resources. */
  dependents: Record<string, string[]>;
  notes: string[];
  /** Optional model-written brief; only ever refers to finding ids that exist. */
  brief?: { model: string; summary: string; questions: { finding: string; question: string }[] };
}

export const SEVERITIES: Severity[] = ['critical', 'high', 'medium', 'low', 'info'];
