import { defineConfig } from '@playwright/test';

// PW_CHANNEL=msedge (or chrome) uses an installed browser instead of the Playwright download.
export default defineConfig({
  testDir: 'e2e',
  timeout: 30_000,
  fullyParallel: true,
  reporter: [['list']],
  use: { baseURL: 'http://127.0.0.1:4173', channel: process.env.PW_CHANNEL || undefined, viewport: { width: 1360, height: 900 }, permissions: ['clipboard-read', 'clipboard-write'] },
  webServer: { command: 'npm run web:build && npx vite preview web --port 4173 --strictPort --host 127.0.0.1', url: 'http://127.0.0.1:4173', reuseExistingServer: !process.env.CI, timeout: 120_000 },
});
