import { asArray, isObj } from '../util';
import type { Severity } from '../types';

export interface Grant {
  action: string;
  resource: string;
  principal: string;
  conditional: boolean;
  statement: number;
}

interface ParsedPolicy {
  allows: Grant[];
  denies: string[];
}

function principals(p: unknown): string[] {
  if (p === undefined) return ['-'];
  if (typeof p === 'string') return [p];
  if (isObj(p)) return Object.entries(p).flatMap(([k, v]) => asArray(v).map((x) => (x === '*' ? '*' : `${k}:${x}`)));
  return ['-'];
}

export function looksLikePolicy(v: unknown): v is string {
  return typeof v === 'string' && v.length < 200_000 && /^\s*\{/.test(v) && /"Statement"/.test(v);
}

export function parsePolicy(json: string | null | undefined): ParsedPolicy | null {
  if (!json) return { allows: [], denies: [] };
  let doc: any;
  try {
    doc = JSON.parse(json);
  } catch {
    return null;
  }
  const out: ParsedPolicy = { allows: [], denies: [] };
  asArray(doc?.Statement).forEach((st: any, statement: number) => {
    if (!isObj(st)) return;
    if (st.Effect === 'Deny') {
      out.denies.push(JSON.stringify([st.Action ?? st.NotAction, st.Resource ?? st.NotResource, st.Principal, st.Condition]));
      return;
    }
    if (st.Effect !== 'Allow') return;
    // NotAction / NotResource / NotPrincipal with Allow grant "everything except": treat as wildcard.
    const actions = st.NotAction !== undefined ? ['*'] : asArray<string>(st.Action);
    const resources = st.NotResource !== undefined ? ['*'] : st.Resource === undefined ? ['-'] : asArray<string>(st.Resource);
    const princ = st.NotPrincipal !== undefined ? ['*'] : principals(st.Principal);
    for (const action of actions)
      for (const resource of resources)
        for (const principal of princ)
          out.allows.push({ action: String(action), resource: String(resource), principal, conditional: isObj(st.Condition) && Object.keys(st.Condition).length > 0, statement });
  });
  return out;
}

/** Does glob `pattern` (IAM-style * and ?) cover `target`? A target containing wildcards is only covered by an equal or broader pattern. */
export function covers(pattern: string, target: string, caseInsensitive = false): boolean {
  if (caseInsensitive) {
    pattern = pattern.toLowerCase();
    target = target.toLowerCase();
  }
  if (pattern === target || pattern === '*') return true;
  if (!pattern.includes('*') && !pattern.includes('?')) return false;
  // Represent wildcards in the target with a sentinel that only a `*` in the pattern can match.
  const t = target.replace(/\*/g, '\u0001').replace(/\?/g, '\u0002');
  const re = new RegExp(
    '^' +
      pattern
        .split('')
        .map((c) => (c === '*' ? '[\\s\\S]*' : c === '?' ? '[^\\u0001]' : c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
        .join('') +
      '$',
  );
  return re.test(t);
}

function covered(g: Grant, before: Grant[]): boolean {
  return before.some(
    (b) => covers(b.action, g.action, true) && covers(b.resource, g.resource) && covers(b.principal, g.principal) && (!b.conditional || g.conditional),
  );
}

const SENSITIVE = [
  /^iam:(\*|passrole|create.*|attach.*|put.*|update.*)$/i,
  /^sts:assumerole$/i,
  /^kms:(\*|decrypt)$/i,
  /^secretsmanager:(\*|getsecretvalue)$/i,
  /^ssm:(\*|getparameter.*)$/i,
  /^organizations:\*$/i,
  /^ec2:\*$/i,
  /^s3:\*$/i,
  /^lambda:(\*|updatefunctioncode|invokefunction)$/i,
];

export interface Widening {
  severity: Severity;
  headline: string;
  grants: Grant[];
  removedDenies: number;
}

export function classify(g: Grant): { severity: Severity; why: string } {
  const allActions = g.action === '*' || g.action === '*:*';
  const svcWild = !allActions && g.action.includes('*');
  const anyRes = g.resource === '*';
  const anyone = g.principal === '*' || g.principal === 'AWS:*';
  if (anyone && !g.conditional) return { severity: 'critical', why: 'grants access to any principal (anonymous / every AWS account) with no condition' };
  if (allActions && (anyRes || g.resource === '-')) return { severity: 'critical', why: 'allows every action on every resource (administrator)' };
  if (allActions) return { severity: 'high', why: 'allows every action on the listed resource' };
  if (anyone) return { severity: 'high', why: 'grants access to any principal, limited only by a condition' };
  const sensitive = SENSITIVE.some((r) => r.test(g.action));
  if (sensitive && anyRes) return { severity: 'high', why: `allows ${g.action} on every resource` };
  if (svcWild && anyRes) return { severity: 'high', why: `allows a whole action family (${g.action}) on every resource` };
  if (sensitive) return { severity: 'medium', why: `adds privilege-sensitive action ${g.action}` };
  if (svcWild || anyRes) return { severity: 'medium', why: svcWild ? `adds wildcard action ${g.action}` : `adds ${g.action} on every resource` };
  return { severity: 'low', why: `adds ${g.action}` };
}

const ORDER: Severity[] = ['critical', 'high', 'medium', 'low', 'info'];

/** Compare two policy documents and describe what the new one allows that the old one did not. */
export function policyWidening(beforeJson: string | null | undefined, afterJson: string): Widening | null | 'unparseable' {
  const after = parsePolicy(afterJson);
  const before = parsePolicy(beforeJson) ?? { allows: [], denies: [] };
  if (!after) return 'unparseable';
  const fresh = after.allows.filter((g) => !covered(g, before.allows));
  const removedDenies = before.denies.filter((d) => !after.denies.includes(d)).length;
  if (!fresh.length && !removedDenies) return null;
  const ranked = fresh.map((g) => ({ g, c: classify(g) })).sort((a, b) => ORDER.indexOf(a.c.severity) - ORDER.indexOf(b.c.severity));
  let severity: Severity = ranked[0]?.c.severity ?? 'low';
  if (removedDenies && ORDER.indexOf(severity) > ORDER.indexOf('medium')) severity = 'medium';
  const headline = ranked[0] ? ranked[0].c.why : `removes ${removedDenies} explicit Deny statement(s)`;
  return { severity, headline, grants: ranked.map((r) => r.g), removedDenies };
}
