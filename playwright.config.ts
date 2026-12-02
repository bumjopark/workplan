import { defineConfig } from '@playwright/test';
import { desktop, localChromium, localServer } from './tests/playwright/shared';

const { origin, webServer } = localServer(8110);

export default defineConfig({
  testDir: './e2e',
  outputDir: './test-results/product',
  testMatch: '*.spec.ts',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 30000,
  use: {
    baseURL: origin,
    extraHTTPHeaders: { Origin: origin },
    ...desktop,
    ...localChromium,
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
  webServer,
});
