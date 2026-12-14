import { parseAllDocuments } from 'yaml';
import type { Review } from './types';
import { deepEqual, resolvePointer } from './util';

export interface EvidenceProblem {
  finding: string;
  pointer: string;
  problem: string;
}

/**
 * Re-resolve every citation in a review against the original inputs.
 * A review is only trustworthy if this returns an empty list: each pointer exists and holds the quoted value.
 */
export function verifyEvidence(r: Review, inputs: { plan?: string; before?: string; after?: string }): EvidenceProblem[] {
  const problems: EvidenceProblem[] = [];
  const docs: Record<string, unknown[]> = {};
  if (inputs.plan !== undefined) docs.plan = [JSON.parse(inputs.plan.replace(/^﻿/, ''))];
  for (const side of ['before', 'after'] as const) if (inputs[side] !== undefined) docs[side] = parseAllDocuments(inputs[side]!).map((d) => d.toJS());
  const all = [...r.findings.map((f) => ({ id: f.id, evidence: f.evidence })), ...r.cost.items.map((c) => ({ id: `cost:${c.resource}`, evidence: c.evidence }))];
  for (const { id, evidence } of all) {
    if (!evidence.length) problems.push({ finding: id, pointer: '', problem: 'no evidence' });
    for (const e of evidence) {
      const doc = docs[e.source]?.[e.doc ?? 0];
      if (doc === undefined) {
        problems.push({ finding: id, pointer: e.pointer, problem: `no input for source "${e.source}"` });
        continue;
      }
      const actual = resolvePointer(doc, e.pointer);
      if (actual === undefined) problems.push({ finding: id, pointer: e.pointer, problem: 'pointer does not resolve' });
      else if (e.value !== undefined && !deepEqual(actual, e.value)) problems.push({ finding: id, pointer: e.pointer, problem: 'quoted value differs from input' });
    }
  }
  return problems;
}
