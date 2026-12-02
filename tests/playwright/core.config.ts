import { defineConfig } from '@playwright/test';

// Business invariants can run without PostgreSQL, email or a browser install.
export default defineConfig({
  testDir: '..',
  testMatch: [
    'project-planning.spec.ts',
    'excel-export.spec.ts',
    'move-gap.spec.ts',
    'review-contracts.spec.ts',
    'unified-work-contract.spec.ts',
    'task-hierarchy.spec.ts',
    'wbs-editing-and-milestones.spec.ts',
    'monthly-workload.spec.ts',
    'baselines.spec.ts',
    'wbs-import.spec.ts',
    'timeline-scales.spec.ts',
    'core-contracts.spec.ts',
    'core-sequences.spec.ts',
    'legacy-person-move.spec.ts',
  ],
  outputDir: '../../test-results/core',
  workers: 1,
  retries: 0,
  timeout: 120000,
});
