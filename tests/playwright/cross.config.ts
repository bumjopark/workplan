import { defineConfig } from '@playwright/test';
import base from './schedule.config';

const engine = (process.env.PLAYWRIGHT_TEST_ENGINE || 'firefox') as 'firefox' | 'webkit';
export default defineConfig({
  ...base,
  testMatch: [
    'handoff.spec.ts',
    'multi-adjust-leave.spec.ts',
    'info-width.spec.ts',
    'progress.spec.ts',
    'bulk-range.spec.ts',
    'independent.spec.ts',
    'usability-review.spec.ts',
    'ui-sequence.spec.ts',
    'person-schedule.spec.ts',
    'person-sequence.spec.ts',
    'review-fixes.spec.ts',
    'direct-adjust.spec.ts',
    'product-navigation.spec.ts',
    'product-recovery.spec.ts',
    'product-vacation.spec.ts',
    'edit-recovery.spec.ts',
    'calendar.spec.ts',
  ],
  use: { ...base.use, browserName: engine, channel: undefined, launchOptions: {} },
});
