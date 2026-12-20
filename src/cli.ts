#!/usr/bin/env node
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { mergePrices, renderMarkdown, renderSarif, renderText, reviewKubernetes, reviewPlanText, verifyEvidence, VERSION, type PriceTables, type Review, type Severity } from './core/index';
import { addBrief } from './llm';

const HELP = `risklens ${VERSION} - risk-ranked change review with cited evidence

Usage:
  risklens plan <plan.json | ->            Review a Terraform plan (terraform show -json tfplan)
  risklens k8s <before> <after>            Review a Kubernetes manifest change (files or directories of YAML)
  risklens verify <review.json> [inputs]   Re-check every citation in a saved JSON review against the inputs
                                           inputs: --plan <file>  |  --before <path> --after <path>

Options:
  -f, --format <text|md|json|sarif>   Output format (default: text)
  -o, --out <file>              Write the report to a file instead of stdout
      --fail-on <level>         Exit 1 if any finding is at or above: critical | high | medium | low | never (default: never)
      --brief                   Add a short reviewer brief written by a model through Fireworks (Nexus Auto).
                                Needs FIREWORKS_API_KEY. Optional: RISKLENS_MODEL (default auto), RISKLENS_BASE_URL.
      --prices <file.json>      Merge a custom monthly USD price table over the built-in one (plan command).
      --no-color                Disable ANSI colours
  -h, --help / -v, --version

Exit codes: 0 ok, 1 --fail-on threshold reached, 2 bad input or usage, 3 a citation failed verification.`;

class UsageError extends Error {}

function readInput(path: string): string {
  if (path === '-') return readFileSync(0, 'utf8');
  if (!existsSync(path)) throw new UsageError(`No such file or directory: ${path}`);
  return readFileSync(path, 'utf8');
}

interface Bundle { text: string; segments: { file: string; startLine: number }[] }

/** A file, or every .yaml/.yml under a directory (sorted), joined into one multi-document stream. */
export function readManifests(path: string): Bundle {
  if (path === '-') return { text: readFileSync(0, 'utf8'), segments: [] };
  if (!existsSync(path)) throw new UsageError(`No such file or directory: ${path}`);
  if (!statSync(path).isDirectory()) return { text: readFileSync(path, 'utf8'), segments: [] };
  const files: string[] = [];
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const p = join(d, e.name);
      if (e.isDirectory()) { if (!e.name.startsWith('.')) walk(p); }
      else if (/\.ya?ml$/i.test(e.name)) files.push(p);
    }
  };
  walk(path);
  let text = '';
  const segments: Bundle['segments'] = [];
  let line = 1;
  for (const f of files) {
    const body = readFileSync(f, 'utf8').replace(/^﻿/, '').replace(/\r\n/g, '\n').replace(/\n*$/, '\n');
    const chunk = `--- # ${relative(path, f).replace(/\\/g, '/')}\n${body}`;
    segments.push({ file: relative(path, f).replace(/\\/g, '/'), startLine: line + 1 });
    text += chunk;
    line += chunk.split('\n').length - 1;
  }
  return { text, segments };
}

function mapLines(r: Review, bundles: Record<string, Bundle>): void {
  const fix = (e: Review['findings'][number]['evidence'][number]) => {
    const segs = bundles[e.source]?.segments;
    if (!segs?.length || !e.line) return;
    const seg = [...segs].reverse().find((s) => e.line! >= s.startLine);
    if (seg) { e.file = seg.file; e.line = e.line - seg.startLine + 1; }
  };
  r.findings.forEach((f) => f.evidence.forEach(fix));
  r.cost.items.forEach((c) => c.evidence.forEach(fix));
}

const LEVELS: Severity[] = ['critical', 'high', 'medium', 'low'];

async function main(argv: string[]): Promise<number> {
  const pos: string[] = [];
  const opt: Record<string, string | boolean> = {};
  const takesValue = new Set(['format', 'out', 'fail-on', 'plan', 'before', 'after', 'prices']);
  const alias: Record<string, string> = { f: 'format', o: 'out', h: 'help', v: 'version' };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '-' || !a.startsWith('-')) { pos.push(a); continue; }
    let [k, v] = a.replace(/^--?/, '').split(/=(.*)/s) as [string, string | undefined];
    k = alias[k] ?? k;
    if (takesValue.has(k)) {
      v ??= argv[++i];
      if (v === undefined) throw new UsageError(`Option --${k} needs a value`);
      opt[k] = v;
    } else if (['help', 'version', 'brief', 'no-color'].includes(k)) opt[k] = true;
    else throw new UsageError(`Unknown option: ${a}`);
  }
  if (opt.version) { console.log(VERSION); return 0; }
  const cmd = pos.shift();
  if (opt.help || !cmd) { console.log(HELP); return cmd || opt.help ? 0 : 2; }
  const format = String(opt.format ?? 'text');
  if (!['text', 'md', 'markdown', 'json', 'sarif'].includes(format)) throw new UsageError(`Unknown format: ${format}`);
  const failOn = String(opt['fail-on'] ?? 'never');
  if (failOn !== 'never' && !LEVELS.includes(failOn as Severity)) throw new UsageError(`Unknown --fail-on level: ${failOn}`);
  let prices: PriceTables | undefined;
  if (opt.prices !== undefined) {
    const file = String(opt.prices);
    const text = readInput(file);
    let doc: unknown;
    try { doc = JSON.parse(text.replace(/^﻿/, '')); } catch (e) { throw new UsageError(`Prices file is not valid JSON (${(e as Error).message}): ${file}`); }
    try { prices = mergePrices(doc); } catch (e) { throw new UsageError(`Invalid prices file ${file}: ${(e as Error).message}`); }
  }

  let r: Review;
  let inputs: { plan?: string; before?: string; after?: string };
  if (cmd === 'verify') {
    if (pos.length !== 1) throw new UsageError('Usage: risklens verify <review.json> --plan <file> | --before <path> --after <path>');
    r = JSON.parse(readInput(pos[0]));
    if (r?.tool !== 'risklens' || !Array.isArray(r.findings)) throw new UsageError(`${pos[0]} is not a RiskLens JSON review`);
    inputs = r.kind === 'terraform'
      ? { plan: readInput(String(opt.plan ?? '')) }
      : { before: readManifests(String(opt.before ?? '')).text, after: readManifests(String(opt.after ?? '')).text };
    const problems = verifyEvidence(r, inputs);
    const total = r.findings.reduce((s, f) => s + f.evidence.length, 0) + r.cost.items.reduce((s, c) => s + c.evidence.length, 0);
    if (problems.length) {
      for (const p of problems) console.error(`FAIL ${p.finding} ${p.pointer}: ${p.problem}`);
      console.error(`${problems.length} of ${total} citations failed verification.`);
      return 3;
    }
    console.log(`OK: all ${total} citations in ${r.findings.length} findings resolve to the quoted values.`);
    return 0;
  }
  if (cmd === 'plan') {
    if (pos.length !== 1) throw new UsageError('Usage: risklens plan <plan.json | ->');
    const plan = readInput(pos[0]);
    try { r = reviewPlanText(plan, { prices }); } catch (e) { throw new UsageError((e as Error).message); }
    inputs = { plan };
  } else if (cmd === 'k8s') {
    if (pos.length !== 2) throw new UsageError('Usage: risklens k8s <before> <after>');
    const before = readManifests(pos[0]), after = readManifests(pos[1]);
    try { r = reviewKubernetes(before.text, after.text); } catch (e) { throw new UsageError((e as Error).message); }
    inputs = { before: before.text, after: after.text };
    const problems0 = verifyEvidence(r, inputs);
    if (problems0.length) { console.error(`Internal error: ${problems0.length} citation(s) failed self-verification.`); return 3; }
    mapLines(r, { before, after });
  } else throw new UsageError(`Unknown command: ${cmd}\n\n${HELP}`);

  // Self-check: never print a review whose citations do not resolve.
  if (cmd === 'plan') {
    const problems = verifyEvidence(r, inputs);
    if (problems.length) {
      for (const p of problems) console.error(`FAIL ${p.finding} ${p.pointer}: ${p.problem}`);
      console.error('Internal error: a citation failed self-verification. Please report this with the input.');
      return 3;
    }
  }

  if (opt.brief) {
    const apiKey = process.env.FIREWORKS_API_KEY;
    if (!apiKey) console.error('warning: --brief skipped, FIREWORKS_API_KEY is not set');
    else if (!r.findings.length) console.error('warning: --brief skipped, there are no findings to summarise');
    else {
      try { r = await addBrief(r, { apiKey, baseUrl: process.env.RISKLENS_BASE_URL, model: process.env.RISKLENS_MODEL }); }
      catch (e) { console.error(`warning: --brief failed (${(e as Error).message}); printing the rule-based review only`); }
    }
  }

  const color = !opt['no-color'] && !opt.out && process.stdout.isTTY === true && !process.env.NO_COLOR;
  const artifactUri = cmd === 'k8s' ? pos[1] : pos[0];
  const text = format === 'json' ? JSON.stringify(r, null, 2)
    : format === 'sarif' ? renderSarif(r, artifactUri, cmd === 'k8s' ? pos[0] : undefined)
      : format === 'text' ? renderText(r, color) : renderMarkdown(r);
  if (opt.out) writeFileSync(String(opt.out), text + '\n');
  else console.log(text);
  if (failOn !== 'never') {
    const idx = LEVELS.indexOf(failOn as Severity);
    if (LEVELS.slice(0, idx + 1).some((l) => r.counts[l] > 0)) return 1;
  }
  return 0;
}

main(process.argv.slice(2)).then(
  (code) => { process.exitCode = code; },
  (e) => {
    if (e instanceof UsageError) { console.error(`risklens: ${e.message}`); process.exitCode = 2; }
    else { console.error(e); process.exitCode = 2; }
  },
);
