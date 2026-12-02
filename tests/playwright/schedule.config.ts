import { defineConfig } from '@playwright/test';
import { desktop, localChromium, localServer } from './shared';

const { port, origin, webServer } = localServer(8111);

export default defineConfig({
  testDir: '..',
  testMatch: '*.spec.ts',
  outputDir: `../../test-results/schedule-${port}`,
  workers: 1,
  fullyParallel: false,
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
