import type { Action, CostItem, Evidence, Finding, ResourceChange, Review, Severity, Verdict } from './types';
import { SEVERITIES } from './types';

export const VERSION = '0.1.0';

const WEIGHT: Record<Severity, number> = { critical: 0.6, high: 0.3, medium: 0.08, low: 0.03, info: 0 };
const RANK: Record<Severity, number> = { critical: 0, high: 1, medium: 2, low: 3, info: 4 };

export function esc(seg: string | number): string {
  return String(seg).replace(/~/g, '~0').replace(/\//g, '~1');
}
export function ptr(...segs: (string | number)[]): string {
  return segs.length ? '/' + segs.map(esc).join('/') : '';
}
/** Resolve an RFC 6901 pointer. Returns undefined when the path does not exist. */
export function resolvePointer(doc: unknown, pointer: string): unknown {
  if (pointer === '') return doc;
  let cur: any = doc;
  for (const raw of pointer.split('/').slice(1)) {
    const seg = raw.replace(/~1/g, '/').replace(/~0/g, '~');
    if (cur === null || typeof cur !== 'object') return undefined;
    cur = Array.isArray(cur) ? cur[Number(seg)] : cur[seg];
  }
  return cur;
}

export function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== typeof b || a === null || b === null || typeof a !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    const bb = b as unknown[];
    return a.length === bb.length && a.every((v, i) => deepEqual(v, bb[i]));
  }
  const ka = Object.keys(a as object), kb = Object.keys(b as object);
  return ka.length === kb.length && ka.every((k) => deepEqual((a as any)[k], (b as any)[k]));
}

export const asArray = <T>(v: T | T[] | null | undefined): T[] => (v == null ? [] : Array.isArray(v) ? v : [v]);
export const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);

export class FindingSink {
  readonly findings: Finding[] = [];
  add(f: Omit<Finding, 'id' | 'weight'>): void {
    if (!f.evidence.length) throw new Error(`rule ${f.ruleId} produced a finding without evidence`);
    this.findings.push({ ...f, id: '', weight: WEIGHT[f.severity] });
  }
}

export function finalize(
  kind: Review['kind'],
  changes: ResourceChange[],
  sink: FindingSink,
  costItems: CostItem[],
  costAssumptions: string,
  dependents: Record<string, string[]>,
  notes: string[],
): Review {
  const findings = [...sink.findings].sort(
    (a, b) => RANK[a.severity] - RANK[b.severity] || a.resource.localeCompare(b.resource) || a.ruleId.localeCompare(b.ruleId),
  );
  findings.forEach((f, i) => (f.id = `F${String(i + 1).padStart(2, '0')}`));
  const counts = Object.fromEntries(SEVERITIES.map((s) => [s, 0])) as Record<Severity, number>;
  for (const f of findings) counts[f.severity]++;
  const actions: Record<Action, number> = { create: 0, update: 0, replace: 0, delete: 0, 'no-op': 0, read: 0 };
  for (const c of changes) actions[c.action]++;
  // Score: noisy-OR, so independent risks compound but never exceed 100.
  // Verdict: decided by the worst severity present, so a pile of medium findings never blocks on its own.
  const score = Math.round(100 * (1 - findings.reduce((p, f) => p * (1 - f.weight), 1)));
  const verdict: Verdict =
    counts.critical > 0 ? 'block' : counts.high > 0 ? 'review-carefully' : counts.medium > 0 || score >= 10 ? 'review' : 'low-risk';
  const monthlyDelta = round2(costItems.reduce((s, c) => s + c.afterMonthly - c.beforeMonthly, 0));
  return {
    tool: 'risklens', version: VERSION, kind, verdict, score, counts, actions, changes, findings,
    cost: { monthlyDelta, currency: 'USD', items: costItems, assumptions: costAssumptions },
    dependents, notes,
  };
}

export const round2 = (n: number) => Math.round(n * 100) / 100;

export const VERDICT_LABEL: Record<Verdict, string> = {
  block: 'BLOCK — needs explicit sign-off',
  'review-carefully': 'REVIEW CAREFULLY',
  review: 'REVIEW',
  'low-risk': 'LOW RISK',
};

export function ev(source: string, pointer: string, value: unknown, note?: string, extra?: Partial<Evidence>): Evidence {
  const e: Evidence = { source, pointer, value };
  if (note) e.note = note;
  return { ...e, ...extra };
}

export function fmtUsd(n: number): string {
  const s = Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${n < 0 ? '-' : n > 0 ? '+' : ''}$${s}`;
}

export function short(v: unknown, max = 160): string {
  if (v === undefined) return '(absent)';
  const s = typeof v === 'string' ? JSON.stringify(v) : JSON.stringify(v);
  return s.length > max ? s.slice(0, max - 1) + '…' : s;
}
