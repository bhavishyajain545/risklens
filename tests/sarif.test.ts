import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { renderSarif, reviewKubernetes, reviewPlanText } from '../src/core/index';
import type { Finding, Review, Severity } from '../src/core/types';

const plan = readFileSync('examples/terraform/shop/plan.json', 'utf8');
const before = readFileSync('examples/k8s/before.yaml', 'utf8');
const after = readFileSync('examples/k8s/after.yaml', 'utf8');

const LEVEL: Record<Severity, string> = { critical: 'error', high: 'error', medium: 'warning', low: 'note', info: 'note' };

function sarif(r: Review, artifactUri = 'input.yaml'): any {
  return JSON.parse(renderSarif(r, artifactUri));
}

/** Structural checks shared by both examples. */
function checkStructure(r: Review, doc: any): void {
  expect(doc.version).toBe('2.1.0');
  expect(doc.runs).toHaveLength(1);
  const { tool, results } = doc.runs[0];
  expect(tool.driver.name).toBe('risklens');
  expect(tool.driver.version).toBe(r.version);
  const ruleIds = tool.driver.rules.map((rule: any) => rule.id);
  expect(ruleIds).toEqual([...new Set(r.findings.map((f) => f.ruleId))]); // one rule per ruleId, no duplicates
  expect(results).toHaveLength(r.findings.length); // one result per finding
  results.forEach((res: any, i: number) => {
    const f: Finding = r.findings[i];
    expect(res.ruleId).toBe(f.ruleId);
    expect(res.ruleIndex).toBe(ruleIds.indexOf(f.ruleId));
    expect(res.level).toBe(LEVEL[f.severity]);
    expect(res.message.text).toContain(f.title);
    expect(res.message.text).toContain(f.resource);
  });
}

describe('renderSarif', () => {
  it('terraform example: structure and severity mapping, no physical locations', () => {
    const r = reviewPlanText(plan);
    const doc = sarif(r, 'plan.json');
    checkStructure(r, doc);
    expect(doc.runs[0].results.every((res: any) => res.locations === undefined)).toBe(true);
    const levels: string[] = doc.runs[0].results.map((res: any) => res.level);
    expect(levels.filter((l) => l === 'error')).toHaveLength(8); // 5 critical + 3 high
    expect(levels.filter((l) => l === 'warning')).toHaveLength(5); // 5 medium
    expect(new Set(levels)).toEqual(new Set(['error', 'warning']));
  });

  it('kubernetes example: structure, severity mapping and physical locations with file and line', () => {
    const r = reviewKubernetes(before, after);
    const doc = sarif(r, 'examples/k8s/after.yaml');
    checkStructure(r, doc);
    doc.runs[0].results.forEach((res: any, i: number) => {
      const e = r.findings[i].evidence.find((ev) => ev.line !== undefined)!;
      const loc = res.locations[0].physicalLocation;
      expect(loc.artifactLocation.uri).toBe('examples/k8s/after.yaml');
      expect(loc.region.startLine).toBe(e.line);
      const text = (e.source === 'before' ? before : after).split('\n')[e.line! - 1];
      expect(text.length).toBeGreaterThan(0);
    });
    // The privileged-container result points at `privileged: true` in after.yaml.
    const priv = r.findings.find((f) => f.ruleId === 'K8S-PRIVILEGED')!;
    const res = doc.runs[0].results.find((x: any) => x.ruleId === 'K8S-PRIVILEGED');
    expect(res.locations[0].physicalLocation.artifactLocation.uri).toBe('examples/k8s/after.yaml');
    expect(after.split('\n')[res.locations[0].physicalLocation.region.startLine - 1]).toMatch(/privileged: true/);
    expect(priv.severity).toBe('critical');
    expect(res.level).toBe('error');
  });

  it('kubernetes evidence in directory inputs cites the file inside the directory', () => {
    const r = reviewKubernetes(before, after);
    const withFile: Finding = { ...r.findings[0], evidence: [{ ...r.findings[0].evidence[0], file: 'apps/pod.yml', line: 10 }] };
    const doc = sarif({ ...r, findings: [withFile] }, 'manifests');
    const loc = doc.runs[0].results[0].locations[0].physicalLocation;
    expect(loc.artifactLocation.uri).toBe('manifests/apps/pod.yml');
    expect(loc.region.startLine).toBe(10);
  });

  it('low and info findings map to note', () => {
    const base = reviewKubernetes(before, after);
    const f = base.findings[0];
    const mk = (severity: Severity) => ({ ...f, id: 'F99', severity });
    const doc = sarif({ ...base, findings: [mk('low'), mk('info'), mk('medium')] });
    expect(doc.runs[0].results.map((res: any) => res.level)).toEqual(['note', 'note', 'warning']);
  });
});
