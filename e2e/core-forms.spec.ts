import { test, expect } from '@playwright/test';
import { writeFileSync } from 'node:fs';
import { calculateSchedule } from '../src/scheduling';
import { assertMovePreservesOthers, assertOthersUnchanged, assertSchedule } from '../tests/scheduleInvariants';
import { assertFormOutcome, exerciseForm, formActions, snapshot } from '../tests/coreBrowserAudit';

for (const action of formActions)
  test(
    `첫 방문의 실제 화면 ${action}: 선택하지 않은 담당자의 일정 보존`,
    { tag: '@scenario-C027' },
    async ({ page }, info) => {
      await page.clock.setFixedTime(new Date('2026-09-15T12:00:00'));
      const errors: string[] = [];
      page.on('pageerror', e => errors.push(e.message));
      await page.goto('/demo');
      await page.getByRole('button', { name: '튜토리얼 건너뛰기', exact: true }).click();
      const before = await snapshot(page);
      await exerciseForm(page, action);
      await expect(page.getByRole('dialog')).toHaveCount(0);
      const after = await snapshot(page);
      assertFormOutcome(before, after, action);
      writeFileSync(
        info.outputPath('boards.json'),
        JSON.stringify({ before, after, schedule: calculateSchedule(after) }, null, 2),
      );
      await page.screenshot({ path: info.outputPath('result.png') });
      assertSchedule(after);
      assertOthersUnchanged(before, after, action === 'handoff' ? ['frontend', 'backend'] : ['frontend']);
      if (action === 'date') assertMovePreservesOthers(before, after, 'demo-3', ['frontend']);
      await page.getByRole('button', { name: '내 변경 되돌리기', exact: true }).click();
      expect(await snapshot(page)).toEqual(before);
      expect(errors).toEqual([]);
    },
  );
