import type { Review } from './types';
import { isTerraformPlan, reviewTerraformPlan, type TerraformReviewOptions } from './terraform/index';
import { looksLikeKubernetes, reviewKubernetes } from './k8s/index';

export * from './types';
export { reviewTerraformPlan, isTerraformPlan, type TerraformReviewOptions } from './terraform/index';
export { mergePrices, type PriceTables } from './terraform/cost';
export { reviewKubernetes, parseManifests, looksLikeKubernetes } from './k8s/index';
export { renderMarkdown, renderSarif, renderText } from './render';
export { resolvePointer, VERDICT_LABEL, fmtUsd, short, VERSION } from './util';
export { verifyEvidence } from './verify';

export type ReviewInput = { kind: 'terraform'; plan: string } | { kind: 'kubernetes'; before: string; after: string };

/** Review one Terraform plan JSON document (as text). */
export function reviewPlanText(text: string, opts?: TerraformReviewOptions): Review {
  let doc: unknown;
  try {
    doc = JSON.parse(text.replace(/^﻿/, ''));
  } catch (e) {
    throw new Error(`The plan is not valid JSON (${(e as Error).message}). Produce it with: terraform show -json tfplan > plan.json`);
  }
  return reviewTerraformPlan(doc, opts);
}

export function review(input: ReviewInput): Review {
  return input.kind === 'terraform' ? reviewPlanText(input.plan) : reviewKubernetes(input.before, input.after);
}

/** Guess what a single blob of text is. */
export function detect(text: string): 'terraform' | 'kubernetes' | 'unknown' {
  const t = text.trimStart();
  if (t.startsWith('{')) {
    try {
      return isTerraformPlan(JSON.parse(t)) ? 'terraform' : 'unknown';
    } catch {
      return 'unknown';
    }
  }
  return looksLikeKubernetes(text) ? 'kubernetes' : 'unknown';
}
