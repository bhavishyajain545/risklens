import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { addBrief, parseBrief } from '../src/llm';
import { reviewPlanText } from '../src/core/index';
import { plan } from './helpers';

const PLAN = 'examples/terraform/shop/plan.json';
const run = (args: string[], input?: string, env: Record<string, string> = {}) =>
  spawnSync(process.execPath, ['dist/cli.js', ...args], { encoding: 'utf8', input, env: { ...process.env, NO_COLOR: '1', ...env } });

beforeAll(() => {
  const b = spawnSync(process.execPath, ['node_modules/tsup/dist/cli-default.js', 'src/cli.ts', '--format', 'esm', '--target', 'node20', '--clean', '--silent'], { encoding: 'utf8' });
  if (b.status !== 0) throw new Error('build failed: ' + b.stderr + b.stdout);
}, 60_000);

describe('cli', () => {
  it('prints a text review and exits 0 by default', () => {
    const r = run(['plan', PLAN]);
    expect(r.status).toBe(0);
    expect(r.stdout).toMatch(/BLOCK/);
    expect(r.stdout).toMatch(/plan\.json#\/resource_changes\/0\/change\/replace_paths/);
    expect(r.stdout).not.toMatch(/\u001b\[/);
  });
  it('--fail-on gates CI', () => {
    expect(run(['plan', PLAN, '--fail-on', 'critical']).status).toBe(1);
    expect(run(['k8s', 'examples/k8s/before.yaml', 'examples/k8s/before.yaml', '--fail-on=low']).status).toBe(0);
  });
  it('reads the plan from stdin and writes JSON that passes `verify`', () => {
    const dir = mkdtempSync(join(tmpdir(), 'risklens-'));
    const out = join(dir, 'review.json');
    expect(run(['plan', '-', '-f', 'json', '-o', out], readFileSync(PLAN, 'utf8')).status).toBe(0);
    const v = run(['verify', out, '--plan', PLAN]);
    expect(v.stdout).toMatch(/^OK: all \d+ citations/);
    // Verifying against a different plan must fail.
    const other = join(dir, 'other.json');
    const doc = JSON.parse(readFileSync(PLAN, 'utf8'));
    doc.resource_changes[0].change.after.storage_encrypted = false;
    writeFileSync(other, JSON.stringify(doc));
    const bad = run(['verify', out, '--plan', other]);
    expect(bad.status).toBe(3);
    expect(bad.stderr).toMatch(/quoted value differs/);
  });
  it('markdown output is a PR-comment-sized report', () => {
    const r = run(['k8s', 'examples/k8s/before.yaml', 'examples/k8s/after.yaml', '--format', 'md']);
    expect(r.stdout).toMatch(/^## RiskLens review: BLOCK/);
    expect(r.stdout).toMatch(/after:\d+ #\/spec\/template\/spec\/containers\/0\/securityContext\/privileged = true/);
    expect(r.stdout.length).toBeLessThan(60_000);
  });
  it('sarif output is valid SARIF 2.1.0', () => {
    const k = run(['k8s', 'examples/k8s/before.yaml', 'examples/k8s/after.yaml', '--format', 'sarif']);
    expect(k.status).toBe(0);
    const doc = JSON.parse(k.stdout);
    expect(doc.version).toBe('2.1.0');
    expect(doc.runs[0].tool.driver.name).toBe('risklens');
    expect(doc.runs[0].results.length).toBeGreaterThan(0);
    const uris: string[] = doc.runs[0].results.map((res: any) => res.locations[0].physicalLocation.artifactLocation.uri);
    expect(new Set(uris)).toEqual(new Set(['examples/k8s/before.yaml', 'examples/k8s/after.yaml'])); // removed objects are located in the before file
    const p = run(['plan', PLAN, '--format', 'sarif']);
    expect(p.status).toBe(0);
    const pd = JSON.parse(p.stdout);
    expect(pd.runs[0].results).toHaveLength(reviewPlanText(readFileSync(PLAN, 'utf8')).findings.length);
    expect(pd.runs[0].results.every((res: any) => res.locations[0].physicalLocation.artifactLocation.uri === PLAN.replace(/\\/g, '/'))).toBe(true);
  });
  it('directories: cites the file and the line inside that file', () => {
    const dir = mkdtempSync(join(tmpdir(), 'risklens-'));
    for (const side of ['a', 'b']) mkdirSync(join(dir, side, 'apps'), { recursive: true });
    const cm = 'apiVersion: v1\nkind: ConfigMap\nmetadata: {name: c}\ndata: {k: v}\n';
    const pod = (priv: boolean) => `# comment\napiVersion: v1\nkind: Pod\nmetadata: {name: p}\nspec:\n  containers:\n    - name: c\n      image: busybox:1.36\n      securityContext:\n        privileged: ${priv}\n`;
    for (const [side, priv] of [['a', false], ['b', true]] as const) {
      writeFileSync(join(dir, side, '00-config.yaml'), cm);
      writeFileSync(join(dir, side, 'apps', 'pod.yml'), pod(priv));
      writeFileSync(join(dir, side, 'README.md'), 'ignored');
    }
    const r = run(['k8s', join(dir, 'a'), join(dir, 'b')]);
    expect(r.stdout).toMatch(/apps\/pod\.yml:10 #\/spec\/containers\/0\/securityContext\/privileged = true/);
    const json = join(dir, 'r.json');
    run(['k8s', join(dir, 'a'), join(dir, 'b'), '-f', 'json', '-o', json]);
    expect(run(['verify', json, '--before', join(dir, 'a'), '--after', join(dir, 'b')]).status).toBe(0);
  });
  it('usage and input errors exit 2 with a one-line message, no stack trace', () => {
    for (const args of [['plan'], ['plan', 'nope.json'], ['plan', 'package.json'], ['k8s', 'examples/k8s/before.yaml'], ['frobnicate'], ['plan', PLAN, '--format', 'xml'], ['plan', PLAN, '--fail-on'], ['plan', PLAN, '--wat']]) {
      const r = run(args);
      expect(r.status, args.join(' ')).toBe(2);
      expect(r.stderr).toMatch(/^risklens: /);
      expect(r.stderr).not.toMatch(/\n\s+at /);
    }
    expect(run([]).status).toBe(2);
    expect(run(['--help']).status).toBe(0);
  });
  it('--prices merges a user table over the built-in one and still notes unknown sizes', () => {
    const dir = mkdtempSync(join(tmpdir(), 'risklens-'));
    const planFile = join(dir, 'plan.json');
    const pricesFile = join(dir, 'prices.json');
    writeFileSync(planFile, JSON.stringify(plan([
      { type: 'aws_instance', name: 'custom', actions: ['create'], after: { instance_type: 'x9.mega' } },
      { type: 'aws_instance', name: 'builtin', actions: ['create'], after: { instance_type: 't3.micro' } },
      { type: 'google_sql_database_instance', name: 'sql', actions: ['create'], after: { settings: [{ tier: 'db-custom-2-7680' }] } },
      { type: 'azurerm_linux_virtual_machine', name: 'vm', actions: ['create'], after: { size: 'Standard_NOPE' } },
    ])));
    writeFileSync(pricesFile, JSON.stringify({
      aws_instance: { 'x9.mega': 123.45 },
      google_sql_database_instance: { 'db-custom-2-7680': 105 },
    }));
    const r = run(['plan', planFile, '--prices', pricesFile, '-f', 'json']);
    expect(r.status).toBe(0);
    const review = JSON.parse(r.stdout);
    expect(review.cost.items.find((c: any) => c.resource === 'aws_instance.custom').afterMonthly).toBe(123.45);
    expect(review.cost.items.find((c: any) => c.resource === 'aws_instance.builtin').afterMonthly).toBeCloseTo(0.0104 * 730, 2);
    expect(review.cost.items.find((c: any) => c.resource === 'google_sql_database_instance.sql').afterMonthly).toBe(105);
    expect(review.notes.join(' ')).toMatch(/1 priced-type resource\(s\) use a size that is not in the built-in price table/);
    const bad = join(dir, 'bad.json');
    writeFileSync(bad, '{"aws_instance":{"x9.mega":"free"}}');
    const err = run(['plan', planFile, '--prices', bad]);
    expect(err.status).toBe(2);
    expect(err.stderr).toMatch(/^risklens: Invalid prices file/);
  });
  it('--brief without a key warns and still prints the rule-based review', () => {
    const r = run(['plan', PLAN, '--brief'], undefined, { FIREWORKS_API_KEY: '' });
    expect(r.status).toBe(0);
    expect(r.stderr).toMatch(/FIREWORKS_API_KEY is not set/);
    expect(r.stdout).not.toMatch(/Reviewer brief/);
  });
});

describe('model brief (against a local stub of the chat-completions API)', () => {
  const review = reviewPlanText(readFileSync(PLAN, 'utf8'));
  const serve = async (reply: (body: any) => { status?: number; content: string }, fn: (url: string, seen: any[]) => Promise<void>) => {
    const seen: any[] = [];
    const srv = createServer((req, res) => {
      let data = '';
      req.on('data', (c) => (data += c));
      req.on('end', () => {
        const body = JSON.parse(data);
        seen.push({ auth: req.headers.authorization, body, url: req.url });
        const r = reply(body);
        res.writeHead(r.status ?? 200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ model: 'accounts/fireworks/models/stub', choices: [{ message: { role: 'assistant', content: r.content } }] }));
      });
    });
    await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', ok));
    try { await fn(`http://127.0.0.1:${(srv.address() as any).port}/v1`, seen); } finally { srv.close(); }
  };
  it('sends model "auto", findings only (no raw plan), and attaches a validated brief', async () => {
    await serve(() => ({ content: '```json\n{"summary":"F01 destroys the orders database.","questions":[{"finding":"F01","question":"Is there a verified backup?"},{"finding":"F99","question":"made up"}]}\n```' }), async (url, seen) => {
      const out = await addBrief(review, { apiKey: 'test-key', baseUrl: url });
      expect(seen[0].url).toBe('/v1/chat/completions');
      expect(seen[0].auth).toBe('Bearer test-key');
      expect(seen[0].body.model).toBe('auto');
      expect(seen[0].body.max_tokens).toBeGreaterThanOrEqual(1500);
      const sent = JSON.stringify(seen[0].body);
      expect(sent).not.toContain('example-only-not-a-secret');
      expect(sent).not.toContain('resource_changes');
      expect(out.brief!.model).toBe('accounts/fireworks/models/stub');
      expect(out.brief!.questions).toEqual([{ finding: 'F01', question: 'Is there a verified backup?' }]);
      expect(out.findings).toEqual(review.findings);
    });
  });
  it('rejects prose, invented finding ids, truncated JSON and HTTP errors', async () => {
    const ids = new Set(['F01']);
    expect(parseBrief('Sure! Here is my review.', ids)).toBeNull();
    expect(parseBrief('{"summary":"F07 is the worst."}', ids)).toBeNull();
    expect(parseBrief('{"summary":""}', ids)).toBeNull();
    expect(parseBrief('{"summary":"F01 is the worst.","questions":[{"finding":"F01","question":"trunc', ids)).toBeNull();
    await serve(() => ({ status: 401, content: '' }), async (url) => {
      await expect(addBrief(review, { apiKey: 'k', baseUrl: url })).rejects.toThrow(/HTTP 401/);
    });
  });
  it('gives the model enough output tokens to finish a brief for a large finding list', async () => {
    await serve((body) => ({
      content: body.max_tokens >= 1500
        ? '{"summary":"F01 destroys the orders database.","questions":[]}'
        : '{"summary":"F01 destroys the orders database.","questions":[{"finding":"F01","question":"trunc',
    }), async (url) => {
      const out = await addBrief(review, { apiKey: 'k', baseUrl: url });
      expect(out.brief!.summary).toBe('F01 destroys the orders database.');
    });
  });
  it('end to end through the CLI', async () => {
    await serve(() => ({ content: '{"summary":"Do not merge until F01 has a backup.","questions":[]}' }), async (url) => {
      const { spawn } = await import('node:child_process');
      const out = await new Promise<string>((ok) => {
        const p = spawn(process.execPath, ['dist/cli.js', 'plan', PLAN, '--brief'], { env: { ...process.env, NO_COLOR: '1', FIREWORKS_API_KEY: 'k', RISKLENS_BASE_URL: url } });
        let s = '';
        p.stdout.on('data', (c) => (s += c));
        p.on('close', () => ok(s));
      });
      expect(out).toMatch(/Reviewer brief \(written by accounts\/fireworks\/models\/stub/);
      expect(out).toMatch(/Do not merge until F01 has a backup/);
    });
  });
});

describe('text rendering of a brief', () => {
  it('wraps a long question under one bullet', async () => {
    const { renderText } = await import('../src/core/index');
    const base = reviewPlanText(readFileSync(PLAN, 'utf8'));
    const question = 'How will the orders database data be preserved during the replacement, given that no final snapshot is taken and deletion protection is switched off in the same change?';
    const text = renderText({ ...base, brief: { model: 'stub', summary: 'Short.', questions: [{ finding: 'F01', question }] } });
    const lines = text.split('\n');
    const first = lines.findIndex((l) => l.startsWith('    - F01: '));
    expect(first).toBeGreaterThan(-1);
    expect(lines[first + 1]).toMatch(/^ {6}\S/); // continuation is indented under the text, with no second bullet
    expect(lines.filter((l) => l.trimStart().startsWith('- ')).length).toBe(1);
    expect((lines[first] + ' ' + lines[first + 1].trim()).replace('    - F01: ', '')).toBe(question);
  });
});
