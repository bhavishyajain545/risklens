import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';

const PLAN = 'examples/terraform/shop/plan.json';

test.beforeEach(async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.goto('/');
  (page as any).__errors = errors;
});
test.afterEach(async ({ page }) => {
  expect((page as any).__errors, 'no console or page errors').toEqual([]);
});

test('terraform example: verdict, findings, verified citations, cost', async ({ page }) => {
  await page.getByTestId('load-example').click();
  await expect(page.getByTestId('verdict')).toContainText('BLOCK');
  await expect(page.getByTestId('actions')).toContainText('3 create · 4 update · 5 replace · 1 delete');
  await expect(page.getByTestId('finding')).toHaveCount(13);
  await expect(page.getByTestId('finding').first()).toHaveAttribute('data-severity', 'critical');
  await expect(page.getByTestId('verify-badge')).toContainText(/^\s*(\d+)\/\1 citations verified/);
  await expect(page.getByTestId('unverified')).toHaveCount(0);
  await expect(page.getByTestId('cost-total')).toHaveText('+$1,749.48');
  await expect(page.getByTestId('blast-graph')).toContainText('4 dependents');
});

test('evidence expands to the cited value', async ({ page }) => {
  await page.getByTestId('load-example').click();
  const first = page.getByTestId('finding').first();
  await expect(first).toContainText('aws_db_instance.orders');
  const ev = first.getByTestId('evidence').filter({ hasText: 'replace_paths' });
  await ev.getByRole('button').click();
  await expect(ev.getByTestId('evidence-context')).toContainText('storage_encrypted');
});

test('severity and category filters', async ({ page }) => {
  await page.getByTestId('load-example').click();
  await page.getByTestId('sev-high').click();
  await expect(page.getByTestId('finding')).toHaveCount(3);
  await expect(page.getByTestId('shown-count')).toHaveText('(3 of 13)');
  await page.getByTestId('cat-iam').click();
  await expect(page.getByTestId('finding')).toHaveCount(1);
  await expect(page.getByTestId('finding')).toContainText('s3:*');
  await page.getByTestId('clear-filters').click();
  await expect(page.getByTestId('finding')).toHaveCount(13);
});

test('kubernetes example: line-numbered evidence shows the source lines', async ({ page }) => {
  await page.getByTestId('tab-kubernetes').click();
  await page.getByTestId('load-example').click();
  await expect(page.getByTestId('verdict')).toContainText('BLOCK');
  await expect(page.getByTestId('unverified')).toHaveCount(0);
  const priv = page.locator('[data-rule="K8S-PRIVILEGED"]');
  await priv.getByRole('button').first().click();
  const ev = priv.getByTestId('evidence').first();
  await expect(ev).toContainText(/after:\d+/);
  await ev.getByRole('button').click();
  await expect(ev.getByTestId('evidence-context')).toContainText('privileged: true');
});

test('uploading a plan file and reviewing it', async ({ page }) => {
  await page.getByTestId('plan-input-file').setInputFiles(PLAN);
  await expect(page.getByTestId('plan-input')).toHaveValue(/"format_version"/);
  await page.getByTestId('review').click();
  await expect(page.getByTestId('finding')).toHaveCount(13);
});

test('copy as PR comment puts markdown on the clipboard; JSON download is a valid review', async ({ page }) => {
  await page.getByTestId('load-example').click();
  await page.getByTestId('copy-md').click();
  await expect(page.getByTestId('copy-md')).toContainText('Copied');
  const md = await page.evaluate(() => navigator.clipboard.readText());
  expect(md).toMatch(/^## RiskLens review: BLOCK/);
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByTestId('download-json').click()]);
  const json = JSON.parse(readFileSync(await dl.path(), 'utf8'));
  expect(json.tool).toBe('risklens');
  expect(json.findings).toHaveLength(13);
});

test('bad input shows an error and no stale result', async ({ page }) => {
  await page.getByTestId('load-example').click();
  await expect(page.getByTestId('result')).toBeVisible();
  await page.getByTestId('plan-input').fill('{"not": "a plan"}');
  await page.getByTestId('review').click();
  await expect(page.getByTestId('error')).toContainText('terraform show -json');
  await expect(page.getByTestId('result')).toHaveCount(0);
  await page.getByTestId('plan-input').fill('');
  await page.getByTestId('review').click();
  await expect(page.getByTestId('error')).toContainText('load the example');
  await page.getByTestId('tab-kubernetes').click();
  await expect(page.getByTestId('error')).toHaveCount(0);
  await page.getByTestId('before-input').fill('a: [1,');
  await page.getByTestId('review').click();
  await expect(page.getByTestId('error')).toContainText('YAML error');
});

test('a harmless change reads as low risk', async ({ page }) => {
  await page.getByTestId('tab-kubernetes').click();
  const m = (img: string) => `apiVersion: apps/v1\nkind: Deployment\nmetadata: {name: web}\nspec:\n  replicas: 2\n  selector: {matchLabels: {app: web}}\n  template:\n    metadata: {labels: {app: web}}\n    spec:\n      containers:\n        - {name: web, image: "${img}"}\n`;
  await page.getByTestId('before-input').fill(m('nginx:1.27.0'));
  await page.getByTestId('after-input').fill(m('nginx:1.27.1'));
  await page.getByTestId('review').click();
  await expect(page.getByTestId('verdict')).toContainText('LOW RISK');
  await expect(page.getByTestId('score')).toHaveText('0');
  await expect(page.getByTestId('finding')).toHaveCount(1);
});

test('usable on a phone-sized viewport without horizontal scroll', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await page.getByTestId('load-example').click();
  await expect(page.getByTestId('verdict')).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
