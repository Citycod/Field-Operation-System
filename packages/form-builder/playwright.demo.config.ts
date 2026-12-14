import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests', testMatch: 'demo-flows.hosted.ts', timeout: 240_000, workers: 1,
  outputDir: '../../docs/demo/playwright-results',
  use: { baseURL: 'http://localhost:3000', channel: 'chrome', headless: true, screenshot: 'off', trace: 'off' },
});
