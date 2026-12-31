import { defineConfig } from '@playwright/test';
import base from './playwright.config';

// Performance run against the production build and the synthetic e2e server. Not part of CI.
// Run `bun run build` first. One worker, so runs do not compete for the CPU.
export default defineConfig({
  ...base,
  testDir: './tests/perf',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: 'list',
  timeout: 300_000,
  webServer: { ...(base.webServer as object), reuseExistingServer: false } as typeof base.webServer
});
